import type { StaffCompensationEntry, StaffMember } from '@coffee-shop/shared';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { shopDate } from '../reporting/format';
import { listStaffMembers } from '../staff/api';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { DataTable, EmptyState } from '../ui/DataTable';
import { ResultCount } from '../ui/FilterBar';
import { formatDate, formatMoney, isDate } from '../ui/format';
import { Icon } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';
import { Panel } from '../ui/Panel';
import { Tabs, useTab } from '../ui/Tabs';
import { AdjustmentsView } from './AdjustmentsView';
import { deleteCompensationEntry, listCompensationEntries } from './api';
import {
  CompensationFilters,
  filterDateError,
  type CompensationFilter,
} from './CompensationFilters';
import { cutoffContaining } from './domain';
import { EntryDialog, errorText } from './EntryDialog';
import { PayslipView } from './PayslipView';
import './compensation.css';

export { currencyToCents } from './money';

const HELP = {
  records: 'Daily salary and commission records.',
  adjustments: 'Manage standalone allowances, bonuses, and advances.',
  payslips: 'Review earnings, advances, and net payable.',
};

export function compensationDefaultRange(now = new Date()): {
  from: string;
  to: string;
} {
  return cutoffContaining(shopDate(now));
}

export function CompensationPage() {
  const [params] = useSearchParams();
  // A link opens the pay period that holds its `?day=`.
  const [initialRange] = useState(() => {
    const day = params.get('day');
    return isDate(day) ? cutoffContaining(day) : compensationDefaultRange();
  });
  const [section, setSection] = useTab(['records', 'adjustments', 'payslips']);
  const [entries, setEntries] = useState<StaffCompensationEntry[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [filter, setFilter] = useState<CompensationFilter>({
    staffMemberId: '',
    ...initialRange,
  });
  const [loading, setLoading] = useState(true);
  const [allEntries, setAllEntries] = useState<StaffCompensationEntry[] | null>(
    null,
  );
  const [pageError, setPageError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<{
    entry: StaffCompensationEntry | null;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] =
    useState<StaffCompensationEntry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const { staffMemberId, from, to } = filter;
  const datesRefused = Boolean(filterDateError(filter));

  useEffect(() => {
    document.title = 'Compensation · UCM Coffee Studio';
    void listStaffMembers({ sort: 'name', direction: 'asc' })
      .then(setStaff)
      .catch(() =>
        setPageError(
          'The staff list could not be loaded. Refresh the page to try again.',
        ),
      );
    void listCompensationEntries({})
      .then(setAllEntries)
      .catch(() =>
        setPageError('Compensation records could not be loaded. Try again.'),
      );
  }, []);

  useEffect(() => {
    if (datesRefused) {
      setLoading(false);
      return;
    }
    let current = true;
    setLoading(true);
    setPageError('');
    void listCompensationEntries({
      staffMemberId: staffMemberId || undefined,
      from: from || undefined,
      to: to || undefined,
    })
      .then((result) => {
        if (current) setEntries(result);
      })
      .catch(() => {
        if (current) {
          setPageError('Compensation records could not be loaded. Try again.');
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [datesRefused, from, staffMemberId, to]);

  function openEntry(entry: StaffCompensationEntry | null) {
    setNotice('');
    setEditing({ entry });
  }

  function reportSaved(saved: StaffCompensationEntry, message: string) {
    setEntries((current) =>
      [...current.filter((entry) => entry.id !== saved.id), saved].sort(
        (left, right) =>
          right.workDate.localeCompare(left.workDate) ||
          left.staffMemberDisplayName.localeCompare(
            right.staffMemberDisplayName,
          ),
      ),
    );
    setAllEntries((current) => [
      ...(current ?? []).filter((entry) => entry.id !== saved.id),
      saved,
    ]);
    setEditing(null);
    setNotice(message);
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await deleteCompensationEntry(deleteTarget.id);
      const others = (current: StaffCompensationEntry[]) =>
        current.filter((entry) => entry.id !== deleteTarget.id);
      setEntries(others);
      setAllEntries((current) => others(current ?? []));
      setNotice(
        `${deleteTarget.staffMemberDisplayName}'s ${formatDate(deleteTarget.workDate)} record was deleted.`,
      );
      setDeleteTarget(null);
    } catch (error) {
      setDeleteError(
        errorText(error, 'The daily record could not be deleted. Try again.'),
      );
    } finally {
      setDeleting(false);
    }
  }

  const rows = datesRefused ? [] : entries;

  return (
    <main className="ui-page compensation-page">
      <PageHeader
        title="Compensation"
        help={HELP[section]}
        actions={
          section === 'records' && (
            <Button kind="primary" onClick={() => openEntry(null)}>
              <Icon name="plus" />
              Add daily record
            </Button>
          )
        }
      />
      <Tabs
        label="Compensation sections"
        value={section}
        onChange={setSection}
        tabs={[
          { value: 'records', label: 'Daily records' },
          { value: 'adjustments', label: 'Adjustments' },
          { value: 'payslips', label: 'Payslips' },
        ]}
      />

      {section === 'records' && notice && (
        <Notice tone="success" title="Compensation records updated">
          <p>{notice}</p>
        </Notice>
      )}
      {pageError && (
        <Notice tone="danger" title="Compensation unavailable">
          <p>{pageError}</p>
        </Notice>
      )}

      {section === 'records' && (
        <>
          <CompensationFilters
            label="Filter compensation records"
            staff={staff}
            value={filter}
            onChange={setFilter}
          />
          <ResultCount busy={loading && rows.length > 0}>
            {loading && rows.length === 0
              ? 'Loading compensation records…'
              : `Showing ${rows.length} ${rows.length === 1 ? 'record' : 'records'}`}
          </ResultCount>
          <Panel>
            <DataTable
              label="Daily compensation records"
              className="compensation-table"
              minWidth="700px"
              rows={rows}
              rowKey={(entry) => entry.id}
              loading={loading}
              empty={
                datesRefused ? (
                  <EmptyState title="Check the dates">
                    <p>Records show when the To date is not before the From date.</p>
                  </EmptyState>
                ) : allEntries?.length === 0 ? (
                  <EmptyState title="No compensation records yet">
                    <p>
                      Add the first daily record for a staff member. Salary and
                      commission can each be zero.
                    </p>
                    <Button onClick={() => openEntry(null)}>
                      Add daily record
                    </Button>
                  </EmptyState>
                ) : (
                  <EmptyState title="No records match these filters">
                    <p>Try another staff member or date range.</p>
                    <Button
                      onClick={() =>
                        setFilter({ staffMemberId: '', from: '', to: '' })
                      }
                    >
                      Clear filters
                    </Button>
                  </EmptyState>
                )
              }
              columns={[
                {
                  key: 'staff',
                  heading: 'Staff member',
                  cell: (entry) => <strong>{entry.staffMemberDisplayName}</strong>,
                },
                {
                  key: 'date',
                  heading: 'Work date',
                  cell: (entry) => formatDate(entry.workDate),
                },
                {
                  key: 'salary',
                  heading: 'Salary',
                  numeric: true,
                  cell: (entry) => formatMoney(entry.salaryCents),
                },
                {
                  key: 'commission',
                  heading: 'Commission',
                  numeric: true,
                  cell: (entry) => formatMoney(entry.commissionCents),
                },
                {
                  key: 'total',
                  heading: 'Daily total',
                  numeric: true,
                  cell: (entry) => (
                    <strong>{formatMoney(entry.dailyTotalCents)}</strong>
                  ),
                },
                {
                  key: 'actions',
                  heading: <span className="sr-only">Actions</span>,
                  cell: (entry) => (
                    <div className="ui-row-actions">
                      <Button
                        aria-label={`Edit ${entry.staffMemberDisplayName}'s ${entry.workDate} record`}
                        onClick={() => openEntry(entry)}
                      >
                        Edit
                      </Button>
                      <Button
                        aria-label={`Delete ${entry.staffMemberDisplayName}'s ${entry.workDate} record`}
                        onClick={() => {
                          setNotice('');
                          setDeleteError('');
                          setDeleteTarget(entry);
                        }}
                      >
                        Delete
                      </Button>
                    </div>
                  ),
                },
              ]}
            />
          </Panel>
        </>
      )}
      {section === 'adjustments' && (
        <AdjustmentsView staff={staff} initialRange={initialRange} />
      )}
      {section === 'payslips' && (
        <PayslipView staff={staff} initialRange={initialRange} />
      )}

      {editing && (
        <EntryDialog
          entry={editing.entry}
          staff={staff}
          findEntry={(memberId, workDate) =>
            entries.find(
              (entry) =>
                entry.staffMemberId === memberId && entry.workDate === workDate,
            )
          }
          onClose={() => setEditing(null)}
          onSaved={reportSaved}
        />
      )}
      {deleteTarget && (
        <ConfirmDialog
          title="Delete daily record?"
          action="Delete record"
          busy={deleting}
          error={deleteError}
          onConfirm={() => void confirmDelete()}
          onClose={() => setDeleteTarget(null)}
        >
          <p>
            This permanently deletes {deleteTarget.staffMemberDisplayName}&apos;s
            record for {formatDate(deleteTarget.workDate)} with a daily total of{' '}
            <strong>{formatMoney(deleteTarget.dailyTotalCents)}</strong>. This
            cannot be undone.
          </p>
        </ConfirmDialog>
      )}
    </main>
  );
}
