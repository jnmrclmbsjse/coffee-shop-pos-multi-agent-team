import type {
  DailyInventoryReport,
  DailyReconciliationWithReopenings,
  PackagingReconciliationRow,
  ProductSales,
  RestockStatusRow,
  SalesReportTotals,
  StockPlacesCount,
} from '@coffee-shop/shared';
import { useMemo, useState, type ReactNode, type Ref } from 'react';
import {
  addMoney,
  CountMethod,
  STORAGE_QUARTERS_PER_UNIT,
} from '@coffee-shop/shared';
import { StockLevelValue } from '../inventory/StockLevelValue';
import { packAmount } from '../inventory/stock-words';
import { Badge, type BadgeTone } from '../ui/Badge';
import { DataTable, EmptyState, type SortState } from '../ui/DataTable';
import { formatDate, formatDateTime, formatMoney } from '../ui/format';
import { Loading, Notice } from '../ui/Notice';
import { Pagination } from '../ui/Pagination';
import { Panel } from '../ui/Panel';
import { TabLinks } from '../ui/Tabs';
import { DayRecord, ReopenedBadge } from './DayRecord';
import {
  formatCount,
  formatOptionalCount,
  formatQuantity,
  formatRestockStatus,
  formatSignedCount,
} from './format';
import './reporting.css';

export function ReportTypeNavigation() {
  return (
    <TabLinks
      label="Report type"
      tabs={[
        { to: '/reports', label: 'Sales', end: true },
        { to: '/reports/expenses', label: 'Expenses' },
        { to: '/reports/daily-inventory', label: 'Daily inventory' },
      ]}
    />
  );
}

export function StatusBadge({ status }: { status: 'open' | 'closed' }) {
  return (
    <Badge tone={status === 'open' ? 'success' : 'neutral'}>
      {status === 'open' ? 'Open' : 'Closed'}
    </Badge>
  );
}

export function Metric({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="report-metric">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export function ReportTotals({ totals }: { totals: SalesReportTotals }) {
  return (
    <dl className="report-totals" aria-label="Report totals">
      <Metric label="Gross sales" value={formatMoney(totals.grossSalesCents)} />
      <Metric label="Cash sales" value={formatMoney(totals.cashSalesCents)} />
      <Metric
        label="Online sales"
        value={formatMoney(totals.onlineSalesCents)}
      />
      <Metric label="Cash tips" value={formatMoney(totals.tipsCents)} />
    </dl>
  );
}

function Variance({ value }: { value: number | null }) {
  if (value === null) {
    return <span aria-label="Variance not available">—</span>;
  }
  if (value === 0) {
    return <span className="report-variance is-even">{formatMoney(value)}</span>;
  }
  const state = value > 0 ? 'Over' : 'Short';
  return (
    <span
      className={`report-variance ${value > 0 ? 'is-over' : 'is-short'}`}
    >
      <small>{state}</small>
      {formatMoney(value)}
    </span>
  );
}

const RECONCILIATION_PAGE_SIZE = 15;

export function ReconciliationTable({
  rows,
  headingRef,
  onDayChanged,
}: {
  rows: DailyReconciliationWithReopenings[];
  headingRef?: Ref<HTMLHeadingElement>;
  onDayChanged: () => void;
}) {
  const [page, setPage] = useState(1);
  const totalPages = Math.max(
    1,
    Math.ceil(rows.length / RECONCILIATION_PAGE_SIZE),
  );
  const firstIndex = (page - 1) * RECONCILIATION_PAGE_SIZE;
  const visibleRows = rows.slice(
    firstIndex,
    firstIndex + RECONCILIATION_PAGE_SIZE,
  );

  return (
    <Panel
      title="Daily reconciliation"
      headingRef={headingRef}
      help="Newest day first. Open Details for tips, cash float, cash added to drawer, cash taken from drawer, the reason for a variance, and the closing record, where you can reopen the day. Cash figures include corrections made while the day was open. The CSV file starts with the oldest day and leaves out the cash float."
    >
      <DataTable
        label="Daily reconciliation"
        stacked
        rows={visibleRows}
        rowKey={(row) => row.tradingDayId}
        empty={<EmptyState title="No days in this range." />}
        detailsLabel={(row) => formatDate(row.date)}
        details={(row) => (
          <>
            <dl className="ui-facts">
              <Fact label="Tips" value={formatMoney(row.tipsCents)} />
              <Fact
                label="Cash float"
                value={formatMoney(row.openingFloatCents)}
              />
              <Fact label="Cash added to drawer" value={formatMoney(row.cashInCents)} />
              <Fact label="Cash taken from drawer" value={formatMoney(row.cashOutCents)} />
              <Fact
                label="Cash expenses"
                value={formatMoney(row.cashExpensesCents)}
              />
              <Fact
                label="Outstanding change"
                value={formatMoney(row.outstandingChangeCents)}
              />
              <Fact
                label="Variance reason"
                value={row.varianceReason ?? 'No reason recorded'}
              />
            </dl>
            <DayRecord day={row} onChanged={onDayChanged} />
          </>
        )}
        columns={[
          {
            key: 'date',
            heading: 'Date',
            cell: (row) => (
              <span className="report-date">{formatDate(row.date)}</span>
            ),
          },
          {
            key: 'status',
            heading: 'Status',
            cell: (row) => (
              <span className="day-status">
                <StatusBadge status={row.status} />
                <ReopenedBadge times={row.timesReopened} />
              </span>
            ),
          },
          {
            key: 'cash',
            heading: 'Cash sales',
            numeric: true,
            cell: (row) => formatMoney(row.cashSalesCents),
          },
          {
            key: 'online',
            heading: 'Online sales',
            numeric: true,
            cell: (row) => formatMoney(row.onlineSalesCents),
          },
          {
            key: 'gross',
            heading: 'Gross',
            numeric: true,
            cell: (row) => formatMoney(row.grossSalesCents),
          },
          {
            key: 'expected',
            heading: 'Expected cash',
            numeric: true,
            cell: (row) => formatMoney(row.expectedCashCents),
          },
          {
            key: 'actual',
            heading: 'Actual cash',
            numeric: true,
            cell: (row) =>
              row.actualCashCents === null ? (
                <span aria-label="Actual cash not recorded">—</span>
              ) : (
                formatMoney(row.actualCashCents)
              ),
          },
          {
            key: 'variance',
            heading: 'Variance',
            numeric: true,
            cell: (row) => <Variance value={row.varianceCents} />,
          },
        ]}
      />
      {totalPages > 1 && (
        <Pagination
          label="Daily reconciliation pages"
          page={page}
          totalPages={totalPages}
          onPage={setPage}
          status={
            <>
              Page {page} of {totalPages} · Trading days {firstIndex + 1}–
              {Math.min(firstIndex + RECONCILIATION_PAGE_SIZE, rows.length)} of{' '}
              {rows.length}
            </>
          }
        />
      )}
    </Panel>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

type ProductSalesSort = 'quantity' | 'cups' | 'revenue';

const PRODUCT_SALES_VALUE: Record<
  ProductSalesSort,
  (product: ProductSales) => number
> = {
  quantity: (product) => product.quantitySold,
  cups: (product) => product.cupsSold,
  revenue: (product) => product.revenueCents,
};

function compareText(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

export function ProductSalesTable({
  products,
  scope,
  allTimeLoading,
  allTimeError,
  onScopeChange,
  headingRef,
}: {
  headingRef?: Ref<HTMLHeadingElement>;
  products: ProductSales[];
  scope: 'range' | 'allTime';
  allTimeLoading: boolean;
  allTimeError: string;
  onScopeChange: (scope: 'range' | 'allTime') => void;
}) {
  const [sort, setSort] = useState<SortState<ProductSalesSort>>({
    key: 'revenue',
    direction: 'desc',
  });
  const allTime = scope === 'allTime';
  const sortedProducts = useMemo(() => {
    const value = PRODUCT_SALES_VALUE[sort.key];
    const order = sort.direction === 'asc' ? 1 : -1;
    return [...products].sort(
      (left, right) =>
        (value(left) - value(right)) * order ||
        compareText(left.productName, right.productName) ||
        compareText(left.productId, right.productId),
    );
  }, [products, sort]);
  const totals = useMemo(
    () => ({
      quantitySold: products.reduce(
        (total, product) => total + product.quantitySold,
        0,
      ),
      cupsSold: products.reduce(
        (total, product) => total + product.cupsSold,
        0,
      ),
      revenueCents: addMoney(...products.map((product) => product.revenueCents)),
    }),
    [products],
  );

  return (
    <Panel
      title="Product sales"
      headingRef={headingRef}
      help="Base products, with all variants combined."
      actions={allTime && <Badge tone="information">All time</Badge>}
    >
      <p
        className={`product-sales-scope${allTime ? ' is-all-time' : ''}`}
        role="status"
      >
        {allTime
          ? 'Showing all time: every recorded business day. The totals, Daily reconciliation and the CSV export still cover the selected report range.'
          : 'Showing the selected report range.'}
      </p>
      <ScopeToggle
        label="Show all time"
        checked={allTime}
        onChange={(checked) => onScopeChange(checked ? 'allTime' : 'range')}
      />
      {allTimeLoading ? (
        <Loading label="Loading all-time product sales…" />
      ) : allTimeError ? (
        <Notice tone="danger" title={allTimeError} />
      ) : (
        <DataTable<ProductSales, ProductSalesSort>
          label="Product sales"
          className="product-sales-table"
          rows={sortedProducts}
          rowKey={(product) => product.productId}
          sort={sort}
          onSort={setSort}
          empty={
            <EmptyState
              title={
                allTime
                  ? 'No product sales have been recorded yet.'
                  : 'No sales in this range.'
              }
            />
          }
          columns={[
            {
              key: 'product',
              heading: 'Product',
              cell: (product) => product.productName,
            },
            {
              key: 'quantity',
              heading: 'Qty sold',
              numeric: true,
              sortable: true,
              firstDirection: 'desc',
              cell: (product) => formatQuantity(product.quantitySold),
            },
            {
              key: 'cups',
              heading: 'Cups',
              numeric: true,
              sortable: true,
              firstDirection: 'desc',
              cell: (product) => formatQuantity(product.cupsSold),
            },
            {
              key: 'revenue',
              heading: 'Revenue',
              numeric: true,
              sortable: true,
              firstDirection: 'desc',
              cell: (product) => formatMoney(product.revenueCents),
            },
          ]}
          footer={
            <tr>
              <th scope="row">Total</th>
              <td className="num">{formatQuantity(totals.quantitySold)}</td>
              <td className="num">{formatQuantity(totals.cupsSold)}</td>
              <td className="num">{formatMoney(totals.revenueCents)}</td>
            </tr>
          }
        />
      )}
    </Panel>
  );
}

function ScopeToggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="report-scope-toggle">
      <label>
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>{label}</span>
      </label>
    </div>
  );
}

function UnavailableCount({
  reason,
  words = 'Unavailable',
}: {
  reason: string;
  words?: string;
}) {
  return (
    <span
      className="report-unavailable"
      aria-label={`${words}: ${reason}. No count was taken; this is not a count of zero.`}
    >
      {words}
    </span>
  );
}

function OptionalCount({
  value,
  reason,
}: {
  value: number | null;
  reason: string;
}) {
  return value === null ? (
    <UnavailableCount reason={reason} />
  ) : (
    <span className="num">{formatOptionalCount(value)}</span>
  );
}

/** From this day on, the shop counts the counter and the storage separately. */
const countsStorage = (row: PackagingReconciliationRow) =>
  row.basis === 'COUNTER_AND_STORAGE';

/** Both places were counted later, but the closing was saved without a total. */
const closedWithoutFullCount = (
  row: PackagingReconciliationRow,
  value: number | null,
  count: StockPlacesCount | null | undefined,
) => countsStorage(row) && value === null && count?.totalQty != null;

function Places({
  counter,
  storage,
}: {
  counter: string | null;
  storage: string | null;
}) {
  return (
    <small className="report-places">
      <span>Counter {counter ?? 'not counted'} ·</span>{' '}
      <span>Storage {storage ?? 'not counted'}</span>
    </small>
  );
}

const countWords = (value: number | null) =>
  value === null ? null : formatCount(value);

/** A cup or lid count, with its two places once the shop counts both. */
function PackagingCount({
  row,
  value,
  count,
  reason,
}: {
  row: PackagingReconciliationRow;
  value: number | null;
  count: StockPlacesCount | null | undefined;
  reason: string;
}) {
  if (closedWithoutFullCount(row, value, count)) {
    return <span className="report-unavailable">Unavailable</span>;
  }
  const isHalf = value === null && count != null && count.totalQty === null;
  if (countsStorage(row) && !count && value === null) {
    return <UnavailableCount words="Not counted" reason={reason} />;
  }
  if (!countsStorage(row) || !count || (!isHalf && count.totalQty !== value)) {
    return <OptionalCount value={value} reason={reason} />;
  }
  return (
    <>
      {isHalf ? (
        <span className="report-unavailable">Half counted</span>
      ) : (
        <OptionalCount value={value} reason={reason} />
      )}
      <Places
        counter={countWords(count.counterQty)}
        storage={countWords(count.storageQty)}
      />
    </>
  );
}

function ExpectedClosing({
  row,
  businessDate,
}: {
  row: PackagingReconciliationRow;
  businessDate: string;
}) {
  if (countsStorage(row) && row.expectedQty === null) {
    return <span className="report-unavailable">No full count yet</span>;
  }
  const start = row.startingPoint;
  const isTodaysOpening =
    start?.phase === 'open' && start.businessDate === businessDate;
  return (
    <>
      <OptionalCount
        value={row.expectedQty}
        reason="expected closing cannot be calculated without an opening count"
      />
      {start && !isTodaysOpening && (
        <small className="report-places">
          <span>From {formatCount(start.qty)},</span>{' '}
          <span>{start.phase === 'open' ? 'opening' : 'closing'} count</span>{' '}
          <span>of {formatDate(start.businessDate)}</span>
        </small>
      )}
    </>
  );
}

function PackagingVariance({ row }: { row: PackagingReconciliationRow }) {
  if (row.varianceQty === null) {
    if (closedWithoutFullCount(row, row.actualQty, row.closingCount)) {
      return <span className="report-unavailable">Unavailable</span>;
    }
    if (countsStorage(row)) {
      const onlyStartMissing =
        row.expectedQty === null && row.closingCount?.totalQty != null;
      return (
        <span className="report-unavailable">
          {onlyStartMissing
            ? 'Needs an earlier full count'
            : 'Needs counter and storage'}
        </span>
      );
    }
    return (
      <UnavailableCount reason="variance cannot be calculated without both opening and closing counts" />
    );
  }

  const state = row.varianceQty > 0
    ? { label: 'Surplus', className: 'is-over' }
    : row.varianceQty < 0
      ? { label: 'Short', className: 'is-short' }
      : { label: 'Even', className: 'is-even' };

  return (
    <span className={`report-variance ${state.className}`}>
      <strong className="num">{formatSignedCount(row.varianceQty)}</strong>
      <small>{state.label}</small>
    </span>
  );
}

export function PackagingReconciliationTable({
  rows,
  businessDate,
  location,
}: {
  rows: PackagingReconciliationRow[];
  businessDate: string;
  location: string;
}) {
  const hasStorage = rows.some(countsStorage);
  return (
    <Panel
      title="Cup and lid reconciliation"
      help={
        hasStorage
          ? 'Physical item counts, counter and storage together. Expected closing is the starting total plus deliveries, less wastage and cups or lids used since then. The starting total is the opening count, or the last full count before it. Variance is actual closing less expected closing.'
          : 'Physical item counts. Expected closing is opening plus deliveries, less wastage and cups or lids used. Variance is actual closing less expected closing.'
      }
    >
      <DataTable
        label={`Cup and lid counts for ${formatDate(businessDate)} at ${location}`}
        className="packaging-report-table"
        stacked
        rows={rows}
        rowKey={(row) => row.inventoryItemId}
        empty={
          <EmptyState title="No cup or lid activity">
            <p>No reconciled packaging items participated on this day.</p>
          </EmptyState>
        }
        columns={[
          {
            key: 'item',
            heading: 'Item',
            rowHeader: true,
            cell: (row) => row.itemName,
          },
          {
            key: 'opening',
            heading: 'Opening',
            numeric: true,
            cell: (row) => (
              <PackagingCount
                row={row}
                value={row.openingQty}
                count={row.openingCount}
                reason="opening count not submitted"
              />
            ),
          },
          {
            key: 'deliveries',
            heading: 'Deliveries',
            numeric: true,
            cell: (row) => formatCount(row.deliveriesQty),
          },
          {
            key: 'wastage',
            heading: 'Wastage',
            numeric: true,
            cell: (row) => formatCount(row.wastageQty),
          },
          {
            key: 'used',
            heading: 'Used by completed sales',
            numeric: true,
            cell: (row) => formatCount(row.soldQty),
          },
          {
            key: 'expected',
            heading: 'Expected closing',
            numeric: true,
            cell: (row) => (
              <ExpectedClosing row={row} businessDate={businessDate} />
            ),
          },
          {
            key: 'actual',
            heading: 'Actual closing',
            numeric: true,
            cell: (row) => (
              <PackagingCount
                row={row}
                value={row.actualQty}
                count={row.closingCount}
                reason="closing count not submitted"
              />
            ),
          },
          {
            key: 'variance',
            heading: 'Variance',
            numeric: true,
            cell: (row) => <PackagingVariance row={row} />,
          },
        ]}
      />
      {rows.length > 0 && (
        <p className="report-footnote">
          {hasStorage ? (
            <>
              <strong>Not counted</strong> means no count was taken. It is not
              the same as a count of zero. <strong>Half counted</strong> means
              that only the counter or only the storage was counted.{' '}
              <strong>No full count yet</strong> means that no earlier count has
              both, so Variance cannot be given.
              {rows.some((row) =>
                closedWithoutFullCount(row, row.actualQty, row.closingCount),
              ) && (
                <>
                  {' '}
                  <strong>Unavailable</strong> means that the day was closed
                  without a full count.
                </>
              )}
            </>
          ) : (
            <>
              <strong>Unavailable</strong> means no count was taken. It is not
              the same as a count of zero. Expected closing and variance are
              also Unavailable when a required count is missing.
            </>
          )}
        </p>
      )}
    </Panel>
  );
}

const RESTOCK_TONE: Record<RestockStatusRow['status'], BadgeTone> = {
  URGENT: 'danger',
  LOW: 'warning',
  BELOW_PAR: 'information',
  ENOUGH: 'success',
};

function RestockCount({
  row,
  hasStorage,
}: {
  row: RestockStatusRow;
  /** Whether this count has storage at all. Older counts have the counter only. */
  hasStorage: boolean;
}) {
  const quarters = row.storageQuarters ?? null;
  const storage =
    quarters === null
      ? null
      : row.countedByPack
        ? packAmount(quarters, row.packName)
        : formatQuantity(quarters / STORAGE_QUARTERS_PER_UNIT);

  if (row.countMethod === CountMethod.LEVEL) {
    return (
      <>
        <StockLevelValue className="restock-level" level={row.level} />
        {hasStorage && (
          <small className="report-places">
            Storage {storage ?? 'not counted'}
          </small>
        )}
      </>
    );
  }
  if (!hasStorage) {
    return row.quantity === null ? (
      <UnavailableCount reason="counted quantity not submitted" />
    ) : (
      <span className="num">{formatCount(row.quantity)}</span>
    );
  }
  return (
    <>
      {row.totalQuantity != null && (
        <span className="num">{formatQuantity(row.totalQuantity)}</span>
      )}
      <Places counter={countWords(row.quantity)} storage={storage} />
    </>
  );
}

function RestockTarget({ row }: { row: RestockStatusRow }) {
  const target =
    row.countMethod === CountMethod.LEVEL ? row.parLevel : row.par;
  if (target === null) {
    return (
      <span className="report-unavailable" aria-label="Unavailable: no par target is configured for this item and day type.">
        Unavailable
      </span>
    );
  }
  return row.countMethod === CountMethod.LEVEL ? (
    <StockLevelValue className="restock-level" level={row.parLevel} />
  ) : (
    <span className="num">{formatCount(row.par!)}</span>
  );
}

export function CountNotesPanel({
  countNotes,
  tableCountId,
  businessDate,
  location,
}: {
  countNotes: DailyInventoryReport['countNotes'];
  // The count the Restock needs table is built from. Its item notes are shown
  // in that table's Notes column, so they are not repeated here.
  tableCountId: string | null;
  businessDate: string;
  location: string;
}) {
  // Item notes from any OTHER count (e.g. the opening count when the table
  // uses the closing one) have no table row to live in, so they stay here —
  // otherwise they would vanish from the report entirely.
  const visible = countNotes
    .map((note) => ({
      ...note,
      itemNotes: note.stockCountId === tableCountId ? [] : note.itemNotes,
    }))
    .filter((note) => note.notes !== null || note.itemNotes.length > 0);

  return (
    <Panel
      title="Inventory session notes"
      help="Notes recorded by staff while counting, opening and closing. Item notes for the count used above appear in the Restock needs table."
    >
      {visible.length === 0 ? (
        <EmptyState title="No session notes for this day">
          <p>
            No opening or closing count for {formatDate(businessDate)} at{' '}
            {location} carried a session note. Item notes, if any, are in the
            Restock needs table. Notes are optional.
          </p>
        </EmptyState>
      ) : (
        <ul className="count-notes-list">
          {visible.map((note) => (
            <li className="count-note" key={note.stockCountId}>
              <div className="count-note-meta">
                <strong>{note.phase === 'open' ? 'Opening' : 'Closing'}</strong>
                <span>
                  {formatDateTime(note.recordedAt)} ·{' '}
                  {note.submittedByNameSnapshot}
                </span>
                {/* Counts are append-only, so a day can carry an original note
                    and a later correction's note. Labelling the correction is
                    what stops the pair reading as a contradiction. */}
                {note.isCorrection && <Badge tone="warning">Correction</Badge>}
              </div>
              {note.notes && <p className="count-note-body">{note.notes}</p>}
              {note.itemNotes.length > 0 && (
                <div className="count-item-notes">
                  <p className="count-item-notes-label">
                    {note.itemNotes.length === 1
                      ? '1 item noted'
                      : `${note.itemNotes.length} items noted`}
                  </p>
                  <ul>
                    {note.itemNotes.map((item) => (
                      <li key={item.inventoryItemId}>
                        <strong>{item.itemName}</strong>
                        <span>{item.notes}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function RestockNeedsPanel({
  restock,
  businessDate,
  location,
}: {
  restock: DailyInventoryReport['restock'];
  businessDate: string;
  location: string;
}) {
  const phase = restock.selectedPhase === 'close' ? 'closing' : 'opening';
  const submittedAt = restock.selectedCountRecordedAt
    ? formatDateTime(restock.selectedCountRecordedAt)
    : '';
  // Defaults to restock-needs-only, which is what this panel has always shown.
  // The toggle reveals ENOUGH items so the same count can be read as a full
  // stock picture without leaving the report.
  const [showAll, setShowAll] = useState(false);
  const rows = showAll
    ? restock.rows
    : restock.rows.filter((row) => row.status !== 'ENOUGH');
  const hasStorage = restock.rows.some((row) => row.storageQuarters != null);
  const enoughCount = restock.rows.length - restock.rows.filter(
    (row) => row.status !== 'ENOUGH',
  ).length;
  // A note is easy to lose behind the default filter, so say when one is hidden.
  const hiddenNotedCount = restock.rows.filter(
    (row) => row.status === 'ENOUGH' && row.notes !== null,
  ).length;

  return (
    <Panel
      title="Restock needs"
      help="Priorities for the selected business day."
    >
      {!restock.hasCount ? (
        <EmptyState title="No count submitted for this day">
          <p>
            No opening or closing count was submitted for{' '}
            {formatDate(businessDate)} at {location}, so a restock list cannot be
            prepared.
          </p>
        </EmptyState>
      ) : (
        <>
          <p className="restock-copy">
            This list uses the {phase} count submitted on {submittedAt}.
            {!hasStorage &&
              ' Storage was not counted separately.'}
          </p>
          <p className="restock-copy">
            {showAll
              ? `Showing all ${restock.rows.length} counted items, including those with Enough stock.`
              : `Showing Urgent, Low, and Below par items only.${
                  enoughCount > 0
                    ? ` ${enoughCount} item${enoughCount === 1 ? '' : 's'} with Enough stock ${enoughCount === 1 ? 'is' : 'are'} hidden${
                        hiddenNotedCount > 0
                          ? `, ${hiddenNotedCount} with a note`
                          : ''
                      }.`
                    : ''
                }`}
          </p>
          <ScopeToggle
            label="Show all counted items"
            checked={showAll}
            onChange={setShowAll}
          />
          <DataTable
            label={
              showAll
                ? 'All counted items, ordered by status, Critical setting, then item name.'
                : 'Items below their restock threshold, ordered by status, Critical setting, then item name.'
            }
            className="restock-report-table"
            stacked
            rows={rows}
            rowKey={(row) => row.inventoryItemId}
            empty={
              <EmptyState
                title={showAll ? 'No items counted' : 'Nothing needs restocking'}
              >
                <p>
                  {showAll
                    ? `The ${phase} count for ${formatDate(businessDate)} at ${location} recorded no items.`
                    : `The ${phase} count for ${formatDate(businessDate)} at ${location} has no Urgent, Low, or Below par items.`}
                </p>
              </EmptyState>
            }
            columns={[
              {
                key: 'item',
                heading: 'Item',
                rowHeader: true,
                cell: (row) => (
                  <>
                    {row.itemName}
                    {row.critical && (
                      <>
                        {' '}
                        <Badge tone="danger">Critical</Badge>
                      </>
                    )}
                  </>
                ),
              },
              {
                key: 'counted',
                heading: 'Counted amount',
                numeric: true,
                cell: (row) => (
                  <RestockCount row={row} hasStorage={hasStorage} />
                ),
              },
              {
                key: 'target',
                heading: 'Target (par)',
                numeric: true,
                cell: (row) => <RestockTarget row={row} />,
              },
              {
                key: 'status',
                heading: 'Status',
                cell: (row) => (
                  <Badge tone={RESTOCK_TONE[row.status]}>
                    {formatRestockStatus(row.status)}
                  </Badge>
                ),
              },
              {
                key: 'notes',
                heading: 'Notes',
                cell: (row) =>
                  row.notes ? (
                    <span className="restock-note">{row.notes}</span>
                  ) : (
                    <>
                      <span aria-hidden="true">—</span>
                      <span className="sr-only">No note</span>
                    </>
                  ),
              },
            ]}
          />
        </>
      )}
    </Panel>
  );
}
