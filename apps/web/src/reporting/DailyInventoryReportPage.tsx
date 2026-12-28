import { useEffect, useState } from 'react';
import type { DailyInventoryReport } from '@coffee-shop/shared';
import { Link, useSearchParams } from 'react-router-dom';
import { IngredientGuidePanel } from '../inventory/IngredientGuidePanel';
import { StockGapsPanel } from '../inventory/StockGapsPanel';
import { getDailyInventoryReport } from './api';
import {
  CountNotesPanel,
  PackagingReconciliationTable,
  ReportingLoading,
  ReportingNotice,
  ReportTypeNavigation,
  RestockNeedsPanel,
} from './components';
import { formatBusinessDate, formatLocation, shopDate } from './format';

/** The day of a link such as `?date=2026-07-20`, or today. */
function dayFromLink(value: string | null): string {
  const today = shopDate();
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today) return today;
  const date = new Date(`${value}T00:00:00.000Z`);
  // JavaScript reads 30 February as 2 March.
  return !Number.isNaN(date.getTime()) &&
    date.toISOString().startsWith(value)
    ? value
    : today;
}

export function DailyInventoryReportPage() {
  const [params] = useSearchParams();
  const [requestedDate, setRequestedDate] = useState(() =>
    dayFromLink(params.get('date')),
  );
  const [report, setReport] = useState<DailyInventoryReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');

  useEffect(() => {
    document.title = 'Daily Inventory Report · UCM Coffee Studio';
  }, []);

  useEffect(() => {
    let current = true;
    if (!requestedDate) {
      setLoading(false);
      setPageError('Choose a business date.');
      return () => {
        current = false;
      };
    }
    setLoading(true);
    setPageError('');

    void getDailyInventoryReport(requestedDate)
      .then((result) => {
        if (current) setReport(result);
      })
      .catch(() => {
        if (current) {
          setPageError(
            `Daily inventory data for ${formatBusinessDate(requestedDate)} could not be loaded. Try another date.`,
          );
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });

    return () => {
      current = false;
    };
  }, [requestedDate]);

  const loadedDate = report?.businessDate ?? requestedDate;
  const location = formatLocation(report?.locationId ?? null);

  return (
    <main className="reporting-page daily-inventory-report-page">
      <ReportTypeNavigation />
      <header className="reporting-page-head">
        <div>
          <p className="reporting-context">
            Business date: {formatBusinessDate(loadedDate)}<br />
            Location: {location}
          </p>
          <h1>Daily inventory report</h1>
          <p>Reconcile packaging counts and review restock needs for one business day.</p>
        </div>
        <span className="read-only-label">Read-only</span>
      </header>

      <section className="report-filter daily-inventory-filter" aria-labelledby="business-date-title">
        <div className="report-filter-copy">
          <h2 id="business-date-title">Select report day</h2>
          <p>Choose one day. The report refreshes automatically.</p>
        </div>
        <label>
          <span>Business date</span>
          <input
            type="date"
            value={requestedDate}
            onChange={(event) => setRequestedDate(event.target.value)}
          />
        </label>
      </section>

      {pageError && <ReportingNotice>{pageError}</ReportingNotice>}
      {loading && !report && (
        <ReportingLoading label={`Loading ${formatBusinessDate(requestedDate)}…`} />
      )}
      {loading && report && (
        <div className="daily-inventory-loading-status" role="status" aria-live="polite">
          Loading {formatBusinessDate(requestedDate)} for {location}…
        </div>
      )}

      {report && (
        <div
          className={`reporting-content${loading ? ' reporting-refreshing' : ''}`}
          aria-busy={loading}
        >
          <p className="applied-range" aria-live="polite">
            <span>Showing</span>
            <strong>{formatBusinessDate(report.businessDate)} · {location}</strong>
          </p>

          {!report.hasInventoryInformation ? (
            <>
              <section className="report-panel" aria-labelledby="no-inventory-title">
                <div className="report-empty">
                  {report.restock.businessDay.openedAt === null ? (
                    <>
                      <strong id="no-inventory-title">Business day not opened</strong>
                      <span>
                        No business day was opened for {formatBusinessDate(report.businessDate)} at{' '}
                        {location}. There is no daily inventory report for this date.
                      </span>
                    </>
                  ) : (
                    <>
                      <strong id="no-inventory-title">
                        Nothing was counted{report.hasSales === false && ' or sold'} on this day
                      </strong>
                      <span>
                        The business day for {formatBusinessDate(report.businessDate)} at {location}{' '}
                        was opened, but it has no counts{report.hasSales === false && ' and no sales'}.
                      </span>
                    </>
                  )}
                </div>
                <div className="report-scope-footer">
                  This report is read-only. To manage item configuration, use{' '}
                  <Link to="/inventory">Inventory settings</Link>.
                </div>
              </section>
              {report.restock.businessDay.openedAt !== null && (
                <IngredientGuidePanel businessDate={report.businessDate} />
              )}
            </>
          ) : (
            <>
              <PackagingReconciliationTable
                rows={report.reconciliation}
                businessDate={report.businessDate}
                location={location}
              />
              <StockGapsPanel businessDate={report.businessDate} />
              <IngredientGuidePanel businessDate={report.businessDate} />
              <RestockNeedsPanel
                restock={report.restock}
                businessDate={report.businessDate}
                location={location}
              />
              <CountNotesPanel
                countNotes={report.countNotes}
                tableCountId={report.restock.selectedCountId}
                businessDate={report.businessDate}
                location={location}
              />
              <p className="report-read-only-note">
                This report is read-only. To manage item configuration, use{' '}
                <Link to="/inventory">Inventory settings</Link>.
              </p>
            </>
          )}
        </div>
      )}
    </main>
  );
}
