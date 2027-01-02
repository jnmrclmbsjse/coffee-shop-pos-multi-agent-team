import type {
  DrawerSalaryEntry,
  StaffCompensationEntry,
  StaffMember,
  UnconfirmedDrawerSalary,
} from '@coffee-shop/shared';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { DrawerSalary } from '../drawer-salary/DrawerSalary';
import { shopDate } from '../reporting/format';
import { deleteFailure } from '../saving/save-failure';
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
import { DELETING_WARNING, useLeaveWarning } from '../ui/use-leave-warning';
import { useAddressOpened } from '../ui/use-address-opened';
import { AdjustmentsView } from './AdjustmentsView';
import { deleteCompensationEntry, listCompensationEntries } from './api';
import {
  CompensationFilters,
  filterDateError,
  type CompensationFilter,
} from './CompensationFilters';
import { cutoffContaining, type CompensationDateRange } from './domain';
import { EntryDialog, type LateResult } from './EntryDialog';
import { PayReminders } from './PayReminders';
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

/**
 * `?from=` and `?to=` hold the dates once they are changed. A link can also open
 * the pay period that holds its `?day=`. `?dates=all` says they were cleared.
 */
function rangeInAddress(params: URLSearchParams): CompensationDateRange {
  const from = params.get('from');
  const to = params.get('to');
  const day = params.get('day');
  if (params.get('dates') === 'all') return { from: '', to: '' };
  if (isDate(from) || isDate(to)) {
    return { from: isDate(from) ? from : '', to: isDate(to) ? to : '' };
  }
  return isDate(day) ? cutoffContaining(day) : compensationDefaultRange();
}

export function CompensationPage() {
  const [section, setSection, [params, updateAddress]] = useTab([
    'records',
    'adjustments',
    'payslips',
  ]);
  /** The three tabs share the dates, so the address stays true. */
  const [range, setRange] = useState(() => rangeInAddress(params));
  /** The other two tabs keep their own copy of the dates, and follow this. */
  const [opened, setOpened] = useState(0);
  useAddressOpened(() => {
    setRange(rangeInAddress(params));
    setStaffMemberId('');
    setOpened((count) => count + 1);
  });
  const [entries, setEntries] = useState<StaffCompensationEntry[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [staffMemberId, setStaffMemberId] = useState('');
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [addingAdjustment, setAddingAdjustment] = useState(false);
  const [canAdjust, setCanAdjust] = useState(true);
  const [allEntries, setAllEntries] = useState<StaffCompensationEntry[] | null>(
    null,
  );
  const [pageError, setPageError] = useState('');
  const [notice, setNotice] = useState('');
  /** The button of a deleted record is gone, so the message takes the focus. */
  const [deleted, setDeleted] = useState(false);
  const [editing, setEditing] = useState<{
    entry: StaffCompensationEntry | null;
    start?: UnconfirmedDrawerSalary;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] =
    useState<StaffCompensationEntry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  useLeaveWarning(deleting, DELETING_WARNING, { isOtherTabSafe: true });
  const deleteTargetRef = useRef(deleteTarget);
  deleteTargetRef.current = deleteTarget;
  /**
   * The answer to a save whose window Back had closed, or that began in the
   * drawer list. Shows on every tab.
   */
  const [late, setLate] = useState<LateResult | null>(null);
  const [lateSaves, setLateSaves] = useState(0);
  /** Go up when pay changed on a tab, and when it changed in the drawer list. */
  const [payVersion, setPayVersion] = useState(0);
  const [drawerVersion, setDrawerVersion] = useState(0);
  const [drawerEntries, setDrawerEntries] = useState<
    DrawerSalaryEntry[] | null
  >([]);
  const pageHeadingRef = useRef<HTMLHeadingElement>(null);
  const { from, to } = range;
  const filter: CompensationFilter = { staffMemberId, from, to };
  const datesRefused = Boolean(filterDateError(range));
  const endAdding = useCallback(() => setAddingAdjustment(false), []);

  // Only Back and Forward can change the tab while a window is open.
  const shownSection = useRef(section);
  useLayoutEffect(() => {
    if (shownSection.current === section) return;
    shownSection.current = section;
    setEditing(null);
    setDeleteTarget(null);
    setAddingAdjustment(false);
    // The message can still be there on the way back, and is no longer new.
    setDeleted(false);
  }, [section]);

  function payChanged() {
    setPayVersion((version) => version + 1);
  }

  function reportLate(result: LateResult) {
    setLate(result);
    if (result.tone !== 'success') return;
    readAgain();
  }

  /** Either tab can have read its list before the save was done. */
  function readAgain() {
    setLateSaves((count) => count + 1);
    payChanged();
  }

  function changeRange(next: CompensationDateRange) {
    setRange({ from: next.from, to: next.to });
    updateAddress({
      day: undefined,
      dates: next.from || next.to ? undefined : 'all',
      from: next.from,
      to: next.to,
    });
  }

  function setFilter(next: CompensationFilter) {
    setStaffMemberId(next.staffMemberId);
    changeRange(next);
  }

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
  }, [lateSaves]);

  useEffect(() => {
    if (datesRefused) {
      setLoading(false);
      return;
    }
    let current = true;
    setLoading(true);
    setPageError('');
    setFailed(false);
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
          setEntries([]);
          setFailed(true);
          setPageError('Compensation records could not be loaded. Try again.');
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [datesRefused, from, lateSaves, staffMemberId, to]);

  function openEntry(
    entry: StaffCompensationEntry | null,
    start?: UnconfirmedDrawerSalary,
  ) {
    setNotice('');
    setLate(null);
    setEditing({ entry, start });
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
    if (editing?.start) {
      reportLate({
        tone: 'success',
        title: 'Daily record saved',
        message,
        takeFocus: true,
      });
      return;
    }
    setNotice(message);
    setDeleted(false);
    payChanged();
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    const closed = () => deleteTargetRef.current !== target;
    const name = `${target.staffMemberDisplayName}'s ${formatDate(target.workDate)} record`;
    setDeleting(true);
    setDeleteError('');
    try {
      await deleteCompensationEntry(deleteTarget.id);
      const others = (current: StaffCompensationEntry[]) =>
        current.filter((entry) => entry.id !== deleteTarget.id);
      setEntries(others);
      setAllEntries((current) => others(current ?? []));
      const message = `${name} was deleted.`;
      if (closed()) {
        reportLate({ tone: 'success', title: 'Daily record deleted', message });
        return;
      }
      setNotice(message);
      setDeleted(true);
      setDeleteTarget(null);
      payChanged();
    } catch (error) {
      const failure = deleteFailure(error, 'daily record');
      if (closed()) {
        reportLate({
          tone: 'danger',
          title: failure.title,
          message: `${name}: ${failure.text}`,
        });
      } else setDeleteError(failure.text);
    } finally {
      setDeleting(false);
    }
  }

  // The last answer can belong to another person or period.
  const rows = datesRefused
    ? []
    : entries.filter(
        (entry) =>
          (!staffMemberId || entry.staffMemberId === staffMemberId) &&
          (!from || entry.workDate >= from) &&
          (!to || entry.workDate <= to),
      );

  return (
    <main className="ui-page compensation-page">
      <PageHeader
        title="Compensation"
        help={HELP[section]}
        headingRef={pageHeadingRef}
        actions={
          section === 'records' ? (
            <Button kind="primary" onClick={() => openEntry(null)}>
              <Icon name="plus" />
              Add daily record
            </Button>
          ) : (
            section === 'adjustments' &&
            canAdjust && (
              <Button kind="primary" onClick={() => {
                  setLate(null);
                  setAddingAdjustment(true);
                }}>
                <Icon name="plus" />
                Add adjustment
              </Button>
            )
          )
        }
      />
      <Tabs
        label="Compensation sections"
        value={section}
        onChange={(next) => {
          setLate(null);
          setSection(next);
        }}
        tabs={[
          { value: 'records', label: 'Daily records' },
          { value: 'adjustments', label: 'Adjustments' },
          { value: 'payslips', label: 'Payslips' },
        ]}
      />

      <DrawerSalary
        payVersion={payVersion}
        tab={section}
        onPayChanged={() => setDrawerVersion((version) => version + 1)}
        onAsk={() => setLate(null)}
        onAddRecord={(start) => openEntry(null, start)}
        onEntriesChange={setDrawerEntries}
        pageHeadingRef={pageHeadingRef}
      />
      {/* The late answer of a closed window says more. */}
      {late?.tone !== 'danger' && <PayReminders shown={range} />}
      {late && (
        <Notice
          tone={late.tone}
          title={late.title}
          takeFocus={late.takeFocus}
        >
          <p>{late.message}</p>
        </Notice>
      )}
      {section === 'records' && notice && (
        <Notice
          tone="success"
          title="Compensation records updated"
          takeFocus={deleted}
        >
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
          {!failed && (
            <>
              <ResultCount busy={loading && rows.length > 0}>
                {loading && rows.length === 0
                  ? 'Loading compensation records…'
                  : `Showing ${rows.length} ${rows.length === 1 ? 'record' : 'records'}`}
              </ResultCount>
              <Panel>
                <DataTable
                  label="Daily compensation records"
                  className="compensation-table"
                  stacked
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
                      label: 'Actions',
                      heading: <span className="sr-only">Actions</span>,
                      cell: (entry) => (
                        <div className="ui-row-actions">
                          <Button
                            aria-label={`Edit ${entry.staffMemberDisplayName}'s ${formatDate(entry.workDate)} record`}
                            onClick={() => openEntry(entry)}
                          >
                            Edit
                          </Button>
                          <Button
                            aria-label={`Delete ${entry.staffMemberDisplayName}'s ${formatDate(entry.workDate)} record`}
                            onClick={() => {
                              setNotice('');
                              setLate(null);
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
        </>
      )}
      {section === 'adjustments' && (
        <AdjustmentsView
          opened={opened}
          staff={staff}
          initialRange={range}
          onRangeChange={changeRange}
          adding={addingAdjustment}
          onAddingEnd={endAdding}
          onAccessChange={setCanAdjust}
          version={drawerVersion + lateSaves}
          onChanged={payChanged}
          onLate={reportLate}
          onCheckList={readAgain}
        />
      )}
      {section === 'payslips' && (
        <PayslipView
          key={opened}
          staff={staff}
          initialRange={
            from && to && !datesRefused ? range : compensationDefaultRange()
          }
          onRangeChange={changeRange}
          version={drawerVersion + lateSaves}
          drawerEntries={drawerEntries}
        />
      )}

      {editing && (
        <EntryDialog
          entry={editing.entry}
          start={editing.start}
          staff={staff}
          onClose={() => setEditing(null)}
          onSaved={reportSaved}
          onLate={reportLate}
          onCheckList={readAgain}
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
