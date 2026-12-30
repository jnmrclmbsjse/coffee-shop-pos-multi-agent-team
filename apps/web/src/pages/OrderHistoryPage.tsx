import { useEffect, useState, type ChangeEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ServiceType,
  type OrderHistoryListItemWithVoid,
  type OrderHistoryListQuery,
  type OrderHistoryListSort,
  type OrderHistoryListWithVoids,
} from '@coffee-shop/shared';
import { VoidRecord } from '../orders/VoidRecord';
import { getOrderHistory } from '../reporting/api';
import {
  DEFAULT_ORDER_HISTORY_QUERY,
  formatOrderHistoryPaymentMethod,
  formatServiceType,
  parseOrderHistoryQuery,
} from '../reporting/orderHistoryFormat';
import { Button } from '../ui/Button';
import {
  DataTable,
  EmptyState,
  SORT_WORDS,
  type SortState,
} from '../ui/DataTable';
import { Field } from '../ui/Field';
import { FilterBar, ResultCount } from '../ui/FilterBar';
import { formatDate, formatDateTime, formatMoney } from '../ui/format';
import { Loading, Notice } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';
import { Pagination } from '../ui/Pagination';
import { Panel } from '../ui/Panel';
import { useAddress } from '../ui/useAddress';
import { useMediaQuery } from '../ui/useMediaQuery';
import { OrderStatusBadge } from './OrderStatusBadge';
import './order-history.css';

const PAGE_SIZES = [5, 10, 25, 50] as const;

/** Nobody paid these, so they have no payment figures. */
function isUnpaid(order: OrderHistoryListItemWithVoid): boolean {
  return order.status === 'Parked' || order.removedUnpaid;
}

function Unavailable({ label }: { label: string }) {
  return <span aria-label={label} className="order-unavailable">—</span>;
}

function Money({
  cents,
  subdued = false,
}: {
  cents: number;
  subdued?: boolean;
}) {
  return (
    <span className={`order-money${subdued ? ' order-money-subdued' : ''}`}>
      {formatMoney(cents)}
    </span>
  );
}

function ChangeOwed({ order }: { order: OrderHistoryListItemWithVoid }) {
  if (isUnpaid(order)) {
    return <Unavailable label="Change owed not available" />;
  }

  const hasSettlementState =
    order.changeOwedCents > 0 && order.changeSettled !== null;
  // The refund for a void includes any change still owed.
  const isSettled = order.changeSettled || order.status === 'Void';
  return (
    <span className="order-change">
      <Money
        cents={order.changeOwedCents}
        subdued={order.changeOwedCents === 0}
      />
      {hasSettlementState && (
        <small className={isSettled ? '' : 'is-outstanding'}>
          {isSettled ? 'Settled' : 'Outstanding'}
        </small>
      )}
    </span>
  );
}

export function OrderHistoryPage() {
  const isPhone = useMediaQuery('(max-width: 760px)');
  const location = useLocation();
  const [searchParams, update] = useAddress();
  const query = parseOrderHistoryQuery(searchParams);
  const queryKey = searchParams.toString();
  const [orders, setOrders] = useState<OrderHistoryListWithVoids | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    document.title = 'Order History · UCM Coffee Studio';
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setPageError('');
    void getOrderHistory(query)
      .then((result) => {
        if (active) setOrders(result);
      })
      .catch(() => {
        if (active) {
          setPageError('Order history could not be loaded. Try again.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [queryKey, attempt]);

  function updateQuery(
    changes: Record<string, string | number | undefined>,
    resetPage = true,
  ) {
    update(resetPage ? { ...changes, page: undefined } : changes);
  }

  function updateFilter(
    key: 'status' | 'paymentMethod' | 'serviceType',
    event: ChangeEvent<HTMLSelectElement>,
  ) {
    updateQuery({ [key]: event.target.value || undefined });
  }

  function sortBy({ key, direction }: SortState<OrderHistoryListSort>) {
    const isDefaultSort = key === DEFAULT_ORDER_HISTORY_QUERY.sort;
    updateQuery({
      sort: isDefaultSort ? undefined : key,
      direction:
        isDefaultSort && direction === DEFAULT_ORDER_HISTORY_QUERY.direction
          ? undefined
          : direction,
    });
  }

  function setPage(page: number) {
    updateQuery(
      {
        page: page === DEFAULT_ORDER_HISTORY_QUERY.page ? undefined : page,
      },
      false,
    );
  }

  const filtered = Boolean(
    query.search || query.status || query.paymentMethod || query.serviceType,
  );
  const firstItem = orders
    ? (orders.page - 1) * orders.pageSize + 1
    : 0;
  const lastItem = orders
    ? Math.min(orders.page * orders.pageSize, orders.totalItems)
    : 0;

  return (
    <main className="ui-page">
      <PageHeader
        title="Order History"
        help="Review sales orders across available business days."
      />

      <FilterBar label="Filter order history">
        <Field label="Customer" className="is-search">
          {(control) => (
            <input
              {...control}
              type="search"
              autoComplete="off"
              placeholder={isPhone ? 'Search by name' : 'Search customer name'}
              value={searchParams.get('search') ?? ''}
              onChange={(event) =>
                updateQuery({ search: event.target.value || undefined })
              }
            />
          )}
        </Field>
        <Field label="Status">
          {(control) => (
            <select
              {...control}
              value={query.status ?? ''}
              onChange={(event) => updateFilter('status', event)}
            >
              <option value="">All</option>
              <option value="Parked">Parked</option>
              <option value="Completed">Completed</option>
              <option value="Void">Void</option>
            </select>
          )}
        </Field>
        <Field label="Payment">
          {(control) => (
            <select
              {...control}
              value={query.paymentMethod ?? ''}
              onChange={(event) => updateFilter('paymentMethod', event)}
            >
              <option value="">All</option>
              <option value="Cash">Cash</option>
              <option value="Online">Online</option>
              <option value="Split">Split</option>
            </select>
          )}
        </Field>
        <Field label="Service">
          {(control) => (
            <select
              {...control}
              value={query.serviceType ?? ''}
              onChange={(event) => updateFilter('serviceType', event)}
            >
              <option value="">All</option>
              {[ServiceType.DINE_IN, ServiceType.TAKE_OUT].map((service) => (
                <option key={service} value={service}>
                  {formatServiceType(service)}
                </option>
              ))}
            </select>
          )}
        </Field>
      </FilterBar>

      {pageError && (
        <Notice tone="danger" title={pageError}>
          <Button onClick={() => setAttempt((current) => current + 1)}>
            Try again
          </Button>
        </Notice>
      )}
      {loading && !orders && <Loading label="Loading order history…" />}

      {orders && (
        <section aria-busy={loading}>
          <ResultCount busy={loading}>
            {orders.totalItems === 0
              ? '0 orders'
              : `Showing ${firstItem}-${lastItem} of ${orders.totalItems} orders`}
          </ResultCount>
          <Panel>
            <DataTable<OrderHistoryListItemWithVoid, OrderHistoryListSort>
              label="Order history across business days"
              className="order-history-table"
              stacked
              minWidth="1080px"
              rows={orders.items}
              rowKey={(order) => order.id}
              detailsLabel={(order) =>
                `order ${order.dayOrderNumber}, ${formatDate(order.businessDay)}`
              }
              sort={{ key: query.sort!, direction: query.direction! }}
              onSort={sortBy}
              empty={
                filtered ? (
                  <EmptyState title="No orders match">
                    <p>Try another name, status, payment or service.</p>
                    <Button
                      onClick={() =>
                        updateQuery({
                          search: undefined,
                          status: undefined,
                          paymentMethod: undefined,
                          serviceType: undefined,
                        })
                      }
                    >
                      Clear filters
                    </Button>
                  </EmptyState>
                ) : (
                  <EmptyState title="No sales orders">
                    <p>Orders show here once a sale is recorded.</p>
                  </EmptyState>
                )
              }
              columns={[
                {
                  key: 'businessDay',
                  heading: 'Business day',
                  sortable: true,
                  sortWords: SORT_WORDS.date,
                  cell: (order) => formatDate(order.businessDay),
                },
                {
                  key: 'orderNumber',
                  heading: 'Order no.',
                  sortable: true,
                  // By day first: the numbers start again each day.
                  sortWords: SORT_WORDS.date,
                  cell: (order) => (
                    <Link
                      className="order-number-link"
                      to={{
                        pathname: `/order-history/${order.id}`,
                        search: location.search,
                      }}
                      aria-label={`Open order ${order.dayOrderNumber} for business day ${formatDate(order.businessDay)}`}
                    >
                      {order.dayOrderNumber}
                    </Link>
                  ),
                },
                // Before the long names, so a tablet shows it without a swipe.
                {
                  key: 'status',
                  heading: 'Status',
                  sortable: true,
                  sortWords: ['Parked first', 'Void first'],
                  cell: (order) => (
                    <>
                      <OrderStatusBadge
                        status={order.status}
                        removedUnpaid={order.removedUnpaid}
                      />
                      {order.voidedAt && (
                        <small>
                          <VoidRecord order={order} />
                        </small>
                      )}
                    </>
                  ),
                },
                {
                  key: 'customer',
                  heading: 'Customer',
                  cell: (order) => (
                    <strong>{order.customerName ?? 'Walk-in'}</strong>
                  ),
                },
                {
                  key: 'service',
                  heading: 'Service',
                  cell: (order) => formatServiceType(order.serviceType),
                },
                {
                  key: 'payment',
                  heading: 'Payment method',
                  cell: (order) =>
                    order.paymentMethod === null ? (
                      <Unavailable label="Not available" />
                    ) : (
                      formatOrderHistoryPaymentMethod(order.paymentMethod)
                    ),
                },
                {
                  key: 'total',
                  heading: 'Order total',
                  numeric: true,
                  sortable: true,
                  firstDirection: isPhone ? 'desc' : 'asc',
                  cell: (order) => <Money cents={order.totalCents} />,
                },
                {
                  key: 'tip',
                  heading: 'Tip',
                  numeric: true,
                  foldable: true,
                  cell: (order) =>
                    isUnpaid(order) ? (
                      <Unavailable label="Tip not available" />
                    ) : (
                      <Money
                        cents={order.tipCents}
                        subdued={order.tipCents === 0}
                      />
                    ),
                },
                {
                  key: 'change',
                  heading: 'Change owed',
                  numeric: true,
                  foldable: true,
                  cell: (order) => <ChangeOwed order={order} />,
                },
                {
                  key: 'completedAt',
                  heading: 'Completed',
                  sortable: true,
                  sortWords: SORT_WORDS.date,
                  cell: (order) =>
                    order.status === 'Completed' && order.completedAt ? (
                      formatDateTime(order.completedAt)
                    ) : (
                      <Unavailable label="Completed time not available" />
                    ),
                },
              ]}
            />
          </Panel>
          {orders.items.length > 0 && (
            <div className="order-history-paging">
              <Field label="Rows per page">
                {(control) => (
                  <select
                    {...control}
                    value={query.pageSize}
                    onChange={(event) => {
                      const pageSize = Number(event.target.value) as
                        OrderHistoryListQuery['pageSize'];
                      updateQuery({
                        pageSize:
                          pageSize === DEFAULT_ORDER_HISTORY_QUERY.pageSize
                            ? undefined
                            : pageSize,
                      });
                    }}
                  >
                    {PAGE_SIZES.map((pageSize) => (
                      <option key={pageSize} value={pageSize}>{pageSize}</option>
                    ))}
                  </select>
                )}
              </Field>
              <Pagination
                label="Order history pages"
                page={orders.page}
                totalPages={orders.totalPages}
                onPage={setPage}
              />
            </div>
          )}
        </section>
      )}
    </main>
  );
}
