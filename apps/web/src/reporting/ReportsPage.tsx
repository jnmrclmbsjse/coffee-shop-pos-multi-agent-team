import { useEffect, useState, type FormEvent } from 'react';
import type {
  ProductSales,
  SalesRangeReportWithReopenings,
} from '@coffee-shop/shared';
import {
  DateRangeLabel,
  ProductSalesTable,
  ReconciliationTable,
  ReportTypeNavigation,
  ReportTotals,
  ReportingLoading,
  ReportingNotice,
} from './components';
import { downloadReportCsv, getAllTimeProductSales, getReport } from './api';
import { rangeError, reportingDefaultRange } from './format';

export function ReportsPage() {
  const [initialRange] = useState(reportingDefaultRange);
  const [from, setFrom] = useState(initialRange.from);
  const [to, setTo] = useState(initialRange.to);
  const [report, setReport] = useState<SalesRangeReportWithReopenings | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [reconciliationPage, setReconciliationPage] = useState(1);
  const [productSalesScope, setProductSalesScope] = useState<
    'range' | 'allTime'
  >('range');
  const [allTimeProducts, setAllTimeProducts] = useState<ProductSales[] | null>(
    null,
  );
  const [allTimeLoading, setAllTimeLoading] = useState(false);
  const [allTimeError, setAllTimeError] = useState('');
  const validationMessage = rangeError(from, to);

  async function loadReport(nextFrom: string, nextTo: string) {
    setReconciliationPage(1);
    setLoading(true);
    setPageError('');
    try {
      setReport(await getReport(nextFrom, nextTo));
    } catch {
      setPageError('Report data could not be loaded. Try the range again.');
    } finally {
      setLoading(false);
    }
  }

  /** The same dates and page, after a day was reopened. */
  async function refreshReport(shown: SalesRangeReportWithReopenings) {
    try {
      setReport(await getReport(shown.from, shown.to));
    } catch {
      setPageError(
        'The day has changed, but the report could not be loaded again. Refresh the page.',
      );
    }
  }

  async function loadAllTimeProductSales() {
    setAllTimeLoading(true);
    setAllTimeError('');
    try {
      setAllTimeProducts(await getAllTimeProductSales());
    } catch {
      setAllTimeError(
        'All-time product sales could not be loaded. Uncheck and re-check Show all time to try again.',
      );
    } finally {
      setAllTimeLoading(false);
    }
  }

  function changeProductSalesScope(scope: 'range' | 'allTime') {
    setProductSalesScope(scope);
    if (
      scope === 'allTime' &&
      allTimeProducts === null &&
      !allTimeLoading
    ) {
      void loadAllTimeProductSales();
    }
  }

  useEffect(() => {
    document.title = 'Reports · UCM Coffee Studio';
    void loadReport(initialRange.from, initialRange.to);
  }, []);

  function applyRange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validationMessage) {
      void loadReport(from, to);
    }
  }

  async function exportCsv() {
    if (validationMessage || exporting) return;
    setExporting(true);
    setPageError('');
    try {
      await downloadReportCsv(from, to);
    } catch {
      setPageError('The CSV could not be downloaded. Try again.');
    } finally {
      setExporting(false);
    }
  }

  return (
    <main className="reporting-page">
      <ReportTypeNavigation />
      <header className="reporting-page-head">
        <div>
          <p className="reporting-context">Sales and cash review</p>
          <h1>Reports</h1>
          <p>Review a date range, reconcile trading days, and export the results.</p>
        </div>
      </header>

      <section className="report-filter" aria-labelledby="range-title">
        <div className="report-filter-copy">
          <h2 id="range-title">Report range</h2>
          <p>Both boundary dates are included.</p>
        </div>
        <form noValidate onSubmit={applyRange}>
          <label>
            <span>From</span>
            <input
              type="date"
              value={from}
              aria-invalid={Boolean(validationMessage)}
              aria-describedby={validationMessage ? 'range-error' : undefined}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <label>
            <span>To</span>
            <input
              type="date"
              value={to}
              aria-invalid={Boolean(validationMessage)}
              aria-describedby={validationMessage ? 'range-error' : undefined}
              onChange={(event) => setTo(event.target.value)}
            />
          </label>
          <button
            className="report-button report-button-primary"
            type="submit"
            disabled={Boolean(validationMessage) || loading}
          >
            Apply range
          </button>
          <button
            className="report-button"
            type="button"
            disabled={Boolean(validationMessage) || exporting}
            onClick={() => void exportCsv()}
          >
            {exporting ? 'Exporting…' : 'Export CSV'}
          </button>
        </form>
        {validationMessage && (
          <p className="report-range-error" id="range-error" role="alert">
            {validationMessage}
          </p>
        )}
      </section>

      {pageError && <ReportingNotice>{pageError}</ReportingNotice>}
      {loading && !report && <ReportingLoading label="Loading report…" />}

      {report && (
        <div className="reporting-content" aria-busy={loading}>
          <div className="applied-range">
            <span>Showing</span>
            <strong><DateRangeLabel from={report.from} to={report.to} /></strong>
            {loading && <span>Updating…</span>}
          </div>
          <ReportTotals totals={report.totals} />
          <ReconciliationTable
            rows={report.dailyReconciliation}
            page={reconciliationPage}
            onPageChange={setReconciliationPage}
            onDayChanged={() => void refreshReport(report)}
          />
          <ProductSalesTable
            products={
              productSalesScope === 'allTime'
                ? (allTimeProducts ?? [])
                : report.topProducts
            }
            scope={productSalesScope}
            allTimeLoading={
              productSalesScope === 'allTime' && allTimeLoading
            }
            allTimeError={
              productSalesScope === 'allTime' ? allTimeError : ''
            }
            onScopeChange={changeProductSalesScope}
          />
        </div>
      )}
    </main>
  );
}
