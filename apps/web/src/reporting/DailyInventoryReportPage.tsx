import { useEffect, useState } from 'react';
import type { DailyInventoryReport } from '@coffee-shop/shared';
import { Link } from 'react-router-dom';
import { EmptyState } from '../ui/DataTable';
import { Field } from '../ui/Field';
import { FilterBar, ResultCount } from '../ui/FilterBar';
import { formatDate } from '../ui/format';
import { Loading, Notice } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';
import { Panel } from '../ui/Panel';
import { getDailyInventoryReport } from './api';
import {
  CountNotesPanel,
  PackagingReconciliationTable,
  ReportTypeNavigation,
  RestockNeedsPanel,
} from './components';
import { formatLocation, shopDate } from './format';

export function DailyInventoryReportPage() {
  const [requestedDate, setRequestedDate] = useState(() => shopDate());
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
            `Daily inventory data for ${formatDate(requestedDate)} could not be loaded. Try another date.`,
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

  const location = formatLocation(report?.locationId ?? null);

  return (
    <main className="ui-page daily-inventory-report-page">
      <PageHeader
        title="Daily inventory report"
        help="Reconcile packaging counts and review restock needs for one business day."
      />
      <ReportTypeNavigation />
      <FilterBar label="Report day">
        <Field label="Business date">
          {(control) => (
            <input
              {...control}
              type="date"
              value={requestedDate}
              onChange={(event) => setRequestedDate(event.target.value)}
            />
          )}
        </Field>
      </FilterBar>

      {pageError && <Notice tone="danger" title={pageError} />}
      {loading && !report && (
        <Loading label={`Loading ${formatDate(requestedDate)}…`} />
      )}

      {report && (
        <>
          <ResultCount busy={loading}>
            Showing{' '}
            <strong>
              {formatDate(report.businessDate)} · {location}
            </strong>
          </ResultCount>
          <div
            className={`ui-page-stack report-content${loading ? ' is-refreshing' : ''}`}
            aria-busy={loading}
          >
            {!report.hasInventoryInformation ? (
              <Panel>
                {report.restock.businessDay.openedAt === null ? (
                  <EmptyState title="Business day not opened">
                    <p>
                      No business day was opened for{' '}
                      {formatDate(report.businessDate)} at {location}. There is no
                      daily inventory report for this date.
                    </p>
                  </EmptyState>
                ) : (
                  <EmptyState title="Nothing reportable for this opened day">
                    <p>
                      The business day for {formatDate(report.businessDate)} at{' '}
                      {location} was opened, but it has no counts, movements, or
                      completed-sale packaging usage.
                    </p>
                  </EmptyState>
                )}
              </Panel>
            ) : (
              <>
                <PackagingReconciliationTable
                  rows={report.reconciliation}
                  businessDate={report.businessDate}
                  location={location}
                />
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
              </>
            )}
            <p>
              To change how an item is counted, go to{' '}
              <Link to="/inventory">Inventory settings</Link>.
            </p>
          </div>
        </>
      )}
    </main>
  );
}
