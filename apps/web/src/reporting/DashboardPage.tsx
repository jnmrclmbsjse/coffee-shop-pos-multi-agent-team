import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  DashboardSalesTrend,
  DashboardTradingDaySummary,
  ProductSales,
  ReportingDashboardWithReopenings,
} from '@coffee-shop/shared';
import { Link } from 'react-router-dom';
import { AttentionPanel } from '../dashboard/AttentionPanel';
import { canKeep, isSameShopDay, readTime } from '../dashboard/keep-answer';
import { useCheckOnReturn } from '../dashboard/use-check-on-return';
import { Button } from '../ui/Button';
import { DataTable, EmptyState } from '../ui/DataTable';
import {
  formatDayAndMonth,
  formatDayNear,
  formatMoney,
} from '../ui/format';
import { Loading, Notice } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';
import { Panel } from '../ui/Panel';
import { getDashboard } from './api';
import { Metric, StatusBadge } from './components';
import { timesReopenedText } from './DayRecord';
import { formatQuantity, reportingDefaultRange, shopDate } from './format';
import './dashboard.css';

const DAY_TITLES = {
  open: 'Current trading day',
  closed: 'Latest closed trading day',
};

function ReportLink({ to, about }: { to: string; about: string }) {
  return (
    <Link
      className="dashboard-link"
      to={to}
      aria-label={`Open report: ${about}`}
    >
      Open report
    </Link>
  );
}

function TradingDay({ summary }: { summary: DashboardTradingDaySummary | null }) {
  if (!summary) {
    return (
      <EmptyState title="No trading day data yet.">
        <p>
          The dashboard will show a summary after the first trading day is
          opened.
        </p>
      </EmptyState>
    );
  }
  return (
    <dl className="summary-metrics">
      <Metric
        label="Gross sales"
        value={formatMoney(summary.grossSalesCents)}
      />
      <Metric
        label="Completed orders"
        value={formatQuantity(summary.orderCount)}
      />
      <Metric label="Cash sales" value={formatMoney(summary.cashSalesCents)} />
      <Metric
        label="Online sales"
        value={formatMoney(summary.onlineSalesCents)}
      />
      <Metric
        label="Average order value"
        value={formatMoney(summary.averageOrderValueCents)}
      />
      <Metric label="Cash tips" value={formatMoney(summary.cashTipsCents)} />
    </dl>
  );
}

const trendMonth = (day?: DashboardSalesTrend) =>
  day && formatDayAndMonth(day.date).split('\u00a0')[1];

function SalesTrend({ trend }: { trend: DashboardSalesTrend[] }) {
  if (trend.length === 0) return <EmptyState title="No sales trend data yet." />;
  const maximum = Math.max(
    1,
    ...trend.map((day) => day.cashSalesCents + day.onlineSalesCents),
  );
  return (
    <>
      <div className="sales-bars" aria-hidden="true">
        {/* Two days can share a date, so the date is no key. */}
        {trend.map((day, index) => {
          const cashHeight = (day.cashSalesCents / maximum) * 100;
          const onlineHeight = (day.onlineSalesCents / maximum) * 100;
          const [number] = formatDayAndMonth(day.date).split('\u00a0');
          const month = trendMonth(day);
          return (
            <div className="sales-bar-day" key={index}>
              <div className="sales-bar-column">
                <span
                  className={`sales-bar-online${cashHeight && onlineHeight ? ' has-gap' : ''}`}
                  style={{ height: `${onlineHeight}%` }}
                />
                <span
                  className="sales-bar-cash"
                  style={{ height: `${cashHeight}%` }}
                />
              </div>
              <span>
                {number}
                {month !== trendMonth(trend[index - 1]) && <span>{month}</span>}
              </span>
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
              cell: (day) => formatDayAndMonth(day.date),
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
  );
}

function TopProducts({ products }: { products: ProductSales[] }) {
  if (products.length === 0) return <EmptyState title="No sales in the last 14 dates." />;
  const maximum = Math.max(1, ...products.map((product) => product.revenueCents));
  return (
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
  );
}

type Sales =
  | { state: 'loading' }
  | { state: 'failed'; pending: boolean }
  | {
      state: 'loaded';
      dashboard: ReportingDashboardWithReopenings;
      readAt: number;
      /** A newer read failed, so these figures stay. */
      old?: boolean;
      pending: boolean;
    };

/** One card of the sales answer, with its own loading, error and retry. */
function SalesWidget({
  title,
  name,
  help,
  actions,
  className,
  sales,
  onRetry,
  announce = false,
  children,
}: {
  title: ReactNode;
  /** Completes "Loading the …" and "The … could not be loaded". */
  name: string;
  help?: ReactNode;
  actions?: ReactNode;
  className?: string;
  sales: Sales;
  onRetry: () => void;
  /** One answer feeds three widgets, so only one of them speaks. */
  announce?: boolean;
  children: (dashboard: ReportingDashboardWithReopenings) => ReactNode;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const asked = useRef(false);

  // A good answer takes away the button that had the keyboard.
  useLayoutEffect(() => {
    if (sales.state !== 'loaded' || sales.old || !asked.current) return;
    asked.current = false;
    if (document.activeElement === document.body) headingRef.current?.focus();
  }, [sales]);

  const loading =
    sales.state === 'loading' || (sales.state === 'failed' && sales.pending);
  const failure = `The ${name} could not be loaded.`;
  const retry = (
    <Button
      aria-label={`Try again: ${name}`}
      busy={sales.state !== 'loading' && sales.pending}
      onClick={() => {
        asked.current = true;
        onRetry();
      }}
    >
      Try again
    </Button>
  );
  return (
    <Panel
      className={className}
      title={title}
      help={help}
      headingRef={headingRef}
      actions={sales.state === 'loaded' && actions}
    >
      {loading && <Loading label={`Loading the ${name}…`} />}
      {sales.state === 'failed' && (
        <div className="dashboard-failure">
          {!sales.pending &&
            (announce ? (
              <Notice tone="danger" title={failure} />
            ) : (
              <p>{failure}</p>
            ))}
          {retry}
        </div>
      )}
      {sales.state === 'loaded' && sales.old && (
        <div className="dashboard-failure dashboard-old">
          {sales.pending ? (
            <p>Updating…</p>
          ) : (
            <p role={announce ? 'alert' : undefined}>
              These figures could not be updated. They are from{' '}
              {readTime(sales.readAt)}.
            </p>
          )}
          {retry}
        </div>
      )}
      {sales.state === 'loaded' && children(sales.dashboard)}
    </Panel>
  );
}

export function DashboardPage() {
  const [sales, setSales] = useState<Sales>({ state: 'loading' });
  const newestLoad = useRef(0);
  const shownSince = useRef<number | null>(null);

  const load = useCallback(async () => {
    const thisLoad = ++newestLoad.current;
    const startedAt = Date.now();
    if (
      shownSince.current !== null &&
      !isSameShopDay(shownSince.current, startedAt)
    ) {
      // The links and buttons go with the figures. The title keeps the keyboard.
      document.activeElement
        ?.closest('.dashboard .ui-panel')
        ?.querySelector('h2')
        ?.focus();
      shownSince.current = null;
      setSales({ state: 'loading' });
    } else {
      setSales((now) =>
        now.state === 'loading' ? now : { ...now, pending: true },
      );
    }
    try {
      const dashboard = await getDashboard();
      if (newestLoad.current !== thisLoad) return;
      shownSince.current = startedAt;
      setSales({
        state: 'loaded',
        dashboard,
        readAt: startedAt,
        pending: false,
      });
    } catch (error) {
      if (newestLoad.current !== thisLoad) return;
      const failedAt = Date.now();
      setSales((now) =>
        now.state === 'loaded' && canKeep(now.readAt, error, failedAt)
          ? { ...now, old: true, pending: false }
          : { state: 'failed', pending: false },
      );
    }
  }, []);

  useCheckOnReturn(load);

  useEffect(() => {
    document.title = 'Dashboard · UCM Coffee Studio';
    return () => {
      newestLoad.current += 1;
    };
  }, []);

  const summary = sales.state === 'loaded' ? sales.dashboard.summary : null;
  const today = shopDate();
  const { from, to } = reportingDefaultRange();
  const lastDates = `/reports?from=${from}&to=${to}`;
  const widget = { sales, onRetry: () => void load() };

  return (
    <div className="dashboard-room">
      <main className="ui-page dashboard">
        <PageHeader
          title="Dashboard"
          help="Review the current trading day and recent sales performance."
        />
        <div className="ui-page-stack">
          <SalesWidget
            {...widget}
            announce
            name="trading day"
            className={summary ? 'trading-summary' : undefined}
            title={summary ? DAY_TITLES[summary.status] : 'Trading day'}
            help={
              summary && (
                <>
                  <StatusBadge status={summary.status} /> Business date{' '}
                  <strong>{formatDayNear(summary.date, today)}</strong>{' '}
                  {summary.timesReopened > 0 && (
                    <Link
                      className="dashboard-reopened"
                      to={`/reports?from=${summary.date}&to=${summary.date}#daily-reconciliation`}
                    >
                      {timesReopenedText(summary.timesReopened)}
                    </Link>
                  )}
                </>
              )
            }
            actions={
              summary && (
                <ReportLink
                  to={`/reports?from=${summary.date}&to=${summary.date}#daily-reconciliation`}
                  about={DAY_TITLES[summary.status]}
                />
              )
            }
          >
            {(dashboard) => <TradingDay summary={dashboard.summary} />}
          </SalesWidget>

          <AttentionPanel />

          <div className="dashboard-panels">
            <SalesWidget
              {...widget}
              name="sales trend"
              className="sales-trend-panel"
              title="Sales trend"
              help="Cash and online takings for trading days in the last 14 dates."
              actions={
                <div className="dashboard-actions">
                  <div className="chart-legend" aria-label="Sales trend legend">
                    <span><i className="cash-swatch" />Cash</span>
                    <span><i className="online-swatch" />Online</span>
                  </div>
                  <ReportLink
                    to={`${lastDates}#daily-reconciliation`}
                    about="Sales trend"
                  />
                </div>
              }
            >
              {(dashboard) => <SalesTrend trend={dashboard.salesTrend} />}
            </SalesWidget>
            <SalesWidget
              {...widget}
              name="top products"
              title="Top base products"
              help="Revenue and quantity sold in the last 14 dates, with variants combined."
              actions={
                <ReportLink
                  to={`${lastDates}#product-sales`}
                  about="Top base products"
                />
              }
            >
              {(dashboard) => <TopProducts products={dashboard.topProducts} />}
            </SalesWidget>
          </div>
        </div>
      </main>
    </div>
  );
}
