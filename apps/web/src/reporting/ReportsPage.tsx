import { useEffect, useState } from 'react';
import type { ProductSales } from '@coffee-shop/shared';
import { Button } from '../ui/Button';
import { ResultCount } from '../ui/FilterBar';
import { Loading, Notice } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';
import {
  ProductSalesTable,
  ReconciliationTable,
  ReportTypeNavigation,
  ReportTotals,
} from './components';
import { downloadReportCsv, getAllTimeProductSales, getReport } from './api';
import { ShotChangesTable } from './ShotChangesTable';
import { DateRangeLabel, ReportFailure, ReportRange } from './ReportRange';
import { useAddress } from '../ui/useAddress';
import { useArrival } from '../ui/use-arrival';
import { useReportRange } from './useReportRange';

export function ReportsPage() {
  const { report, loading, error, retry, ...range } = useReportRange(
    useAddress(),
    getReport,
    'Report data could not be loaded.',
  );
  const reconciliationRef = useArrival('daily-reconciliation', report !== null);
  const productSalesRef = useArrival('product-sales', report !== null);
  const [exportError, setExportError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [productSalesScope, setProductSalesScope] = useState<
    'range' | 'allTime'
  >('range');
  const [allTimeProducts, setAllTimeProducts] = useState<ProductSales[] | null>(
    null,
  );
  const [allTimeLoading, setAllTimeLoading] = useState(false);
  const [allTimeError, setAllTimeError] = useState('');

  useEffect(() => {
    document.title = 'Reports · UCM Coffee Studio';
  }, []);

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
    if (scope === 'allTime' && allTimeProducts === null && !allTimeLoading) {
      void loadAllTimeProductSales();
    }
  }

  async function exportCsv() {
    setExporting(true);
    setExportError('');
    try {
      await downloadReportCsv(range.from, range.to);
    } catch {
      setExportError('The CSV could not be downloaded. Try again.');
    } finally {
      setExporting(false);
    }
  }

  const allTime = productSalesScope === 'allTime';

  return (
    <main className="ui-page">
      <PageHeader
        title="Reports"
        help="Review a date range, reconcile trading days, and export the results."
      />
      <ReportTypeNavigation />
      <ReportRange
        {...range}
        actions={
          <Button
            busy={exporting}
            disabled={Boolean(range.invalid)}
            onClick={() => void exportCsv()}
          >
            {exporting ? 'Exporting…' : 'Export CSV'}
          </Button>
        }
      />

      {error && <ReportFailure message={error} onRetry={retry} />}
      {exportError && <Notice tone="danger" title={exportError} />}
      {loading && !report && <Loading label="Loading report…" />}

      {report && (
        <div aria-busy={loading}>
          <ResultCount busy={loading}>
            Showing <DateRangeLabel from={report.from} to={report.to} />
          </ResultCount>
          <div className="ui-page-stack">
            <ReportTotals totals={report.totals} />
            <ReconciliationTable
              key={`${report.from}/${report.to}`}
              rows={report.dailyReconciliation}
              onDayChanged={retry}
              headingRef={reconciliationRef}
            />
            <ProductSalesTable
              headingRef={productSalesRef}
              products={
                allTime ? (allTimeProducts ?? []) : report.topProducts
              }
              scope={productSalesScope}
              allTimeLoading={allTime && allTimeLoading}
              allTimeError={allTime ? allTimeError : ''}
              onScopeChange={changeProductSalesScope}
            />
            {report.shotChanges && (
              <ShotChangesTable rows={report.shotChanges} />
            )}
          </div>
        </div>
      )}
    </main>
  );
}
