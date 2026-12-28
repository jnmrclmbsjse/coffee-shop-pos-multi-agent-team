import { useEffect, useState } from 'react';
import { ExpenseButtonsDialog } from '../expenses/ExpenseButtonsDialog';
import { Button } from '../ui/Button';
import { DataTable, EmptyState } from '../ui/DataTable';
import { ResultCount } from '../ui/FilterBar';
import { formatDate, formatDateTime, formatMoney } from '../ui/format';
import { Loading } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';
import { Panel } from '../ui/Panel';
import { getExpenseReport } from './api';
import { Metric, ReportTypeNavigation, StatusBadge } from './components';
import { DateRangeLabel, ReportFailure, ReportRange } from './ReportRange';
import { useAddress } from '../ui/useAddress';
import { useReportRange } from './useReportRange';

function categoryLabel(category: string | null): string {
  return category ?? 'Uncategorised';
}

export function ExpensesReportPage() {
  const { report, loading, error, retry, ...range } = useReportRange(
    useAddress(),
    getExpenseReport,
    'Expense data could not be loaded.',
  );

  const [editingButtons, setEditingButtons] = useState(false);

  useEffect(() => {
    document.title = 'Expenses Report · UCM Coffee Studio';
  }, []);

  return (
    <main className="ui-page">
      <PageHeader
        title="Reports"
        help="See what was paid from the cash drawer."
        actions={
          <Button onClick={() => setEditingButtons(true)}>
            Expense buttons
          </Button>
        }
      />
      {editingButtons && (
        <ExpenseButtonsDialog onClose={() => setEditingButtons(false)} />
      )}
      <ReportTypeNavigation />
      <ReportRange {...range} />

      {error && <ReportFailure message={error} onRetry={retry} />}
      {loading && !report && <Loading label="Loading expenses…" />}

      {report && (
        <div aria-busy={loading}>
          <ResultCount busy={loading}>
            Showing <DateRangeLabel from={report.from} to={report.to} />
          </ResultCount>

          {report.items.length === 0 ? (
            <Panel>
              <EmptyState title="No expenses in this range">
                <p>Choose another range to review recorded expenses.</p>
              </EmptyState>
            </Panel>
          ) : (
            <div className="ui-page-stack">
              <dl className="report-totals" aria-label="Expense totals">
                <Metric
                  label="Total expenses"
                  value={formatMoney(report.totalCents)}
                />
              </dl>

              <Panel title="By category" help="Largest expense total first.">
                <DataTable
                  label="Expenses by category"
                  rows={report.byCategory}
                  rowKey={(group) => group.category ?? '__uncategorized'}
                  columns={[
                    {
                      key: 'category',
                      heading: 'Category',
                      cell: (group) => categoryLabel(group.category),
                    },
                    {
                      key: 'entries',
                      heading: 'Entries',
                      numeric: true,
                      cell: (group) => group.entryCount,
                    },
                    {
                      key: 'total',
                      heading: 'Total',
                      numeric: true,
                      cell: (group) => formatMoney(group.totalCents),
                    },
                  ]}
                />
              </Panel>

              <Panel
                title="Expense entries"
                help="Newest business date and recording time first."
              >
                <DataTable
                  label="Expense entries"
                  stacked
                  rows={report.items}
                  rowKey={(item) => item.id}
                  columns={[
                    {
                      key: 'date',
                      heading: 'Business date',
                      cell: (item) => (
                        <span className="expense-date">
                          {formatDate(item.businessDate)}{' '}
                          <StatusBadge status={item.dayStatus} />
                        </span>
                      ),
                    },
                    {
                      key: 'amount',
                      heading: 'Amount',
                      numeric: true,
                      cell: (item) => formatMoney(item.amountCents),
                    },
                    {
                      key: 'recorded',
                      heading: 'Recorded',
                      cell: (item) => formatDateTime(item.recordedAt),
                    },
                    {
                      key: 'category',
                      heading: 'Category',
                      cell: (item) => categoryLabel(item.category),
                    },
                    {
                      key: 'description',
                      heading: 'Description',
                      cell: (item) => (
                        <>
                          {[item.salaryStaffName, item.description]
                            .filter(Boolean)
                            .join(' / ') || 'None'}
                          {item.amended && <small>Amended</small>}
                        </>
                      ),
                    },
                    {
                      key: 'recordedBy',
                      heading: 'Recorded by',
                      cell: (item) => item.recordedByName ?? '—',
                    },
                  ]}
                />
              </Panel>
            </div>
          )}
        </div>
      )}
    </main>
  );
}
