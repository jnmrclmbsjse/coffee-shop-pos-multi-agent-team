import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type {
  DashboardSalesTrend,
  ProductSales,
  ReportingDashboardWithReopenings,
} from '@coffee-shop/shared';
import { AttentionPanel } from '../dashboard/AttentionPanel';
import { DataTable, EmptyState } from '../ui/DataTable';
import { formatDate, formatMoney } from '../ui/format';
import { Loading, Notice } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';
import { Panel } from '../ui/Panel';
import { getDashboard } from './api';
import { Metric, StatusBadge } from './components';
import { timesReopenedText } from './DayRecord';
import { formatQuantity } from './format';

function SalesTrend({ trend }: { trend: DashboardSalesTrend[] }) {
  const maximum = Math.max(
    1,
    ...trend.map((day) => day.cashSalesCents + day.onlineSalesCents),
  );

  return (
    <Panel
      className="sales-trend-panel"
      title="Sales trend"
      help="Cash and online takings for trading days in the last 14 dates."
      actions={
        <div className="chart-legend" aria-label="Sales trend legend">
          <span><i className="cash-swatch" />Cash</span>
          <span><i className="online-swatch" />Online</span>
        </div>
      }
    >
      {trend.length === 0 ? (
        <EmptyState title="No sales trend data yet." />
      ) : (
        <>
          <div className="sales-bars" aria-hidden="true">
            {/* Two days can share a date, so the date is no key. */}
            {trend.map((day, index) => {
              const cashHeight = (day.cashSalesCents / maximum) * 100;
              const onlineHeight = (day.onlineSalesCents / maximum) * 100;
              return (
                <div className="sales-bar-day" key={index}>
                  <div className="sales-bar-column">
                    <span
                      className="sales-bar-online"
                      style={{ height: `${onlineHeight}%` }}
                    />
                    <span
                      className="sales-bar-cash"
                      style={{ height: `${cashHeight}%` }}
                    />
                  </div>
                  <span>{Number(day.date.slice(-2))}</span>
                </div>
              );
            })}
          </div>
          <details className="chart-data">
            <summary>Read sales values</summary>
            <DataTable
              label="Sales trend values"
              rows={trend}
              rowKey={(day) => String(trend.indexOf(day))}
              columns={[
                {
                  key: 'date',
                  heading: 'Date',
                  cell: (day) => formatDate(day.date),
                },
                {
                  key: 'cash',
                  heading: 'Cash',
                  numeric: true,
                  cell: (day) => formatMoney(day.cashSalesCents),
                },
                {
                  key: 'online',
                  heading: 'Online',
                  numeric: true,
                  cell: (day) => formatMoney(day.onlineSalesCents),
                },
                {
                  key: 'gross',
                  heading: 'Gross',
                  numeric: true,
                  cell: (day) =>
                    formatMoney(day.cashSalesCents + day.onlineSalesCents),
                },
              ]}
            />
          </details>
        </>
      )}
    </Panel>
  );
}

function TopProducts({ products }: { products: ProductSales[] }) {
  const maximum = Math.max(1, ...products.map((product) => product.revenueCents));
  return (
    <Panel
      title="Top base products"
      help="Revenue and quantity sold, with variants combined."
    >
      {products.length === 0 ? (
        <EmptyState title="No sales in this range." />
      ) : (
        <ol className="product-bars">
          {products.map((product) => (
            <li key={product.productId}>
              <span className="product-bar-label">
                <strong>{product.productName}</strong>
                <small>{formatQuantity(product.quantitySold)} sold</small>
              </span>
              <strong className="num">{formatMoney(product.revenueCents)}</strong>
              <span className="product-bar-track" aria-hidden="true">
                <span
                  style={{
                    width: `${Math.max(0, product.revenueCents / maximum) * 100}%`,
                  }}
                />
              </span>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

export function DashboardPage() {
  const [dashboard, setDashboard] = useState<ReportingDashboardWithReopenings | null>(
    null,
  );
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'Dashboard · UCM Coffee Studio';
    let active = true;
    void getDashboard()
      .then((result) => {
        if (active) setDashboard(result);
      })
      .catch(() => {
        if (active) {
          setError('Dashboard data could not be loaded. Refresh the page to try again.');
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="ui-page">
      <PageHeader
        title="Dashboard"
        help="Review the current trading day and recent sales performance."
      />
      <AttentionPanel />

      {error && <Notice tone="danger" title={error} />}
      {!dashboard && !error && <Loading label="Loading dashboard…" />}

      {dashboard && (
        <div className="ui-page-stack">
          {dashboard.summary ? (
            <section className="trading-summary" aria-labelledby="summary-title">
              <header>
                <div>
                  <div className="summary-title">
                    <h2 id="summary-title">
                      {dashboard.summary.status === 'open'
                        ? 'Current trading day'
                        : 'Latest closed trading day'}
                    </h2>
                    <StatusBadge status={dashboard.summary.status} />
                    {dashboard.summary.timesReopened > 0 && (
                      <Link
                        className="dashboard-reopened"
                        to={`/reports?from=${dashboard.summary.date}&to=${dashboard.summary.date}`}
                      >
                        {timesReopenedText(dashboard.summary.timesReopened)}
                      </Link>
                    )}
                  </div>
                  <p>
                    Business date{' '}
                    <strong>{formatDate(dashboard.summary.date)}</strong>
                  </p>
                </div>
              </header>
              <dl className="summary-metrics">
                <Metric
                  label="Completed orders"
                  value={formatQuantity(dashboard.summary.orderCount)}
                  note="Paid orders"
                />
                <Metric
                  label="Gross sales"
                  value={formatMoney(dashboard.summary.grossSalesCents)}
                  note="Cash and online"
                />
                <Metric
                  label="Cash sales"
                  value={formatMoney(dashboard.summary.cashSalesCents)}
                />
                <Metric
                  label="Online sales"
                  value={formatMoney(dashboard.summary.onlineSalesCents)}
                />
                <Metric
                  label="Average order value"
                  value={formatMoney(dashboard.summary.averageOrderValueCents)}
                />
                <Metric
                  label="Cash tips"
                  value={formatMoney(dashboard.summary.cashTipsCents)}
                />
              </dl>
            </section>
          ) : (
            <Panel>
              <EmptyState title="No trading day data yet.">
                <p>
                  The dashboard will show a summary after the first trading day
                  is opened.
                </p>
              </EmptyState>
            </Panel>
          )}
          <div className="dashboard-panels">
            <SalesTrend trend={dashboard.salesTrend} />
            <TopProducts products={dashboard.topProducts} />
          </div>
        </div>
      )}
    </main>
  );
}
