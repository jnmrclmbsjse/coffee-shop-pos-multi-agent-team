import {
  CompensationAdjustmentKind,
  type StaffCompensationAdjustment,
  type StaffMember,
} from '@coffee-shop/shared';
import { useEffect, useRef, useState } from 'react';
import { deleteFailure } from '../saving/save-failure';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { DataTable, EmptyState } from '../ui/DataTable';
import { ResultCount } from '../ui/FilterBar';
import { formatDate, formatDateRange, formatMoney } from '../ui/format';
import { Notice } from '../ui/Notice';
import { DELETING_WARNING, useLeaveWarning } from '../ui/use-leave-warning';
import { Panel } from '../ui/Panel';
import { useMounted } from '../ui/use-mounted';
import { AdjustmentDialog, savedAdjustmentText } from './AdjustmentDialog';
import {
  CompensationApiError,
  deleteCompensationAdjustment,
  listCompensationAdjustments,
} from './api';
import {
  CompensationFilters,
  filterDateError,
  type CompensationFilter,
} from './CompensationFilters';
import {
  adjustmentKindLabel,
  signedAdjustmentAmount,
  sortAdjustments,
} from './domain';
import type { LateResult } from './EntryDialog';

const KIND_TONES: Record<CompensationAdjustmentKind, BadgeTone> = {
  [CompensationAdjustmentKind.ALLOWANCE]: 'success',
  [CompensationAdjustmentKind.BONUS]: 'information',
  [CompensationAdjustmentKind.ADVANCE]: 'danger',
};

function isInScope(
  adjustment: StaffCompensationAdjustment,
  { staffMemberId, from, to }: CompensationFilter,
): boolean {
  return (!staffMemberId || adjustment.staffMemberId === staffMemberId)
    && (!from || adjustment.effectiveDate >= from)
    && (!to || adjustment.effectiveDate <= to);
}

export function AdjustmentsView({
  opened,
  staff,
  initialRange,
  onRangeChange,
  adding,
  onAddingEnd,
  onAccessChange,
  version,
  onChanged,
  onLate,
  onCheckList,
}: {
  /** Goes up when a link, Back or Forward opens this page again. */
  opened: number;
  staff: StaffMember[];
  initialRange: { from: string; to: string };
  onRangeChange: (range: { from: string; to: string }) => void;
  /** The page header holds the Add button. */
  adding: boolean;
  onAddingEnd: () => void;
  onAccessChange: (allowed: boolean) => void;
  /** Goes up when pay changed outside this tab. Reads the list again. */
  version: number;
  onChanged: () => void;
  onLate: (result: LateResult) => void;
  onCheckList: () => void;
}) {
  const mounted = useMounted();
  const [adjustments, setAdjustments] = useState<StaffCompensationAdjustment[]>(
    [],
  );
  const [allAdjustments, setAllAdjustments] = useState<
    StaffCompensationAdjustment[] | null
  >(null);
  const [filter, setFilter] = useState<CompensationFilter>({
    staffMemberId: '',
    ...initialRange,
  });
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [pageError, setPageError] = useState('');
  const [notice, setNotice] = useState('');
  /** The button of a deleted item is gone, so the message takes the focus. */
  const [deleted, setDeleted] = useState(false);
  const [editing, setEditing] = useState<StaffCompensationAdjustment | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] =
    useState<StaffCompensationAdjustment | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  useLeaveWarning(deleting, DELETING_WARNING, { isOtherTabSafe: true });
  const { staffMemberId, from, to } = filter;
  const datesRefused = Boolean(filterDateError(filter));

  // Only the filters start again. A window that is open keeps what was typed.
  const openedRef = useRef(opened);
  useEffect(() => {
    if (openedRef.current === opened) return;
    openedRef.current = opened;
    setFilter({ staffMemberId: '', ...initialRange });
    setNotice('');
  }, [opened]);

  useEffect(() => {
    if (adding) setNotice('');
  }, [adding]);

  useEffect(() => {
    onAccessChange(!accessDenied);
  }, [accessDenied, onAccessChange]);

  useEffect(() => {
    void listCompensationAdjustments({})
      .then(setAllAdjustments)
      .catch((error: unknown) => {
        if (error instanceof CompensationApiError && error.status === 403) {
          setAccessDenied(true);
        }
      });
  }, [version]);

  useEffect(() => {
    if (datesRefused) {
      setLoading(false);
      return;
    }
    let current = true;
    setLoading(true);
    setPageError('');
    setFailed(false);
    setAccessDenied(false);
    void listCompensationAdjustments({
      staffMemberId: staffMemberId || undefined,
      from: from || undefined,
      to: to || undefined,
    })
      .then((result) => {
        if (current) setAdjustments(result);
      })
      .catch((error: unknown) => {
        if (!current) return;
        if (error instanceof CompensationApiError && error.status === 403) {
          setAccessDenied(true);
        } else {
          setAdjustments([]);
          setFailed(true);
          setPageError(
            'Compensation adjustments could not be loaded. Try again.',
          );
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [datesRefused, from, staffMemberId, to, version]);

  function openAdjustment(adjustment: StaffCompensationAdjustment) {
    setNotice('');
    setEditing(adjustment);
  }

  function closeWindow() {
    setEditing(null);
    onAddingEnd();
  }

  function changeFilter(next: CompensationFilter) {
    setFilter(next);
    onRangeChange(next);
  }

  function reportSaved(saved: StaffCompensationAdjustment) {
    const others = (current: StaffCompensationAdjustment[]) =>
      current.filter((adjustment) => adjustment.id !== saved.id);
    setAdjustments((current) =>
      sortAdjustments([
        ...others(current),
        ...(isInScope(saved, filter) ? [saved] : []),
      ]),
    );
    setAllAdjustments((current) =>
      sortAdjustments([...others(current ?? []), saved]),
    );
    setNotice(savedAdjustmentText(saved, Boolean(editing)));
    setDeleted(false);
    onChanged();
    closeWindow();
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await deleteCompensationAdjustment(deleteTarget.id);
      const message = `${adjustmentKindLabel(deleteTarget.kind)} “${deleteTarget.description}” was permanently deleted.`;
      if (!mounted.current) {
        onLate({ tone: 'success', title: 'Adjustment deleted', message });
        return;
      }
      const others = (current: StaffCompensationAdjustment[]) =>
        current.filter((adjustment) => adjustment.id !== deleteTarget.id);
      setAdjustments(others);
      setAllAdjustments((current) => others(current ?? []));
      setNotice(message);
      setDeleted(true);
      setDeleteTarget(null);
      onChanged();
    } catch (error) {
      const failure = deleteFailure(error, 'adjustment');
      if (!mounted.current) {
        onLate({
          tone: 'danger',
          title: failure.title,
          message: `${adjustmentKindLabel(deleteTarget.kind)} “${deleteTarget.description}”: ${failure.text}`,
        });
      } else if (error instanceof CompensationApiError && error.status === 403) {
        setDeleteTarget(null);
        setAccessDenied(true);
      } else setDeleteError(failure.text);
    } finally {
      setDeleting(false);
    }
  }

  if (accessDenied) {
    return (
      <Notice tone="danger" title="Access denied">
        <p>
          You do not have permission to view staff compensation adjustments.
        </p>
      </Notice>
    );
  }

  // The last answer can belong to another person or period.
  const rows = datesRefused
    ? []
    : adjustments.filter((adjustment) => isInScope(adjustment, filter));

  return (
    <>
      {notice && (
        <Notice
          tone="success"
          title="Compensation adjustments updated"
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
      <CompensationFilters
        label="Filter compensation adjustments"
        staff={staff}
        value={filter}
        onChange={changeFilter}
      />
      {!failed && (
        <>
          <ResultCount busy={loading && rows.length > 0}>
            {loading && rows.length === 0
              ? 'Loading compensation adjustments…'
              : `Showing ${rows.length} ${rows.length === 1 ? 'adjustment' : 'adjustments'}${from && to && !datesRefused ? `, ${formatDateRange(from, to)}` : ''}`}
          </ResultCount>
          <Panel
            title="Adjustments"
            help="Standalone allowances, bonuses, and advances."
          >
            <DataTable
              label="Compensation adjustments table"
              className="adjustment-table"
              stacked
              rows={rows}
              rowKey={(adjustment) => adjustment.id}
              loading={loading}
              empty={
                datesRefused ? (
                  <EmptyState title="Check the dates">
                    <p>
                      Adjustments show when the To date is not before the From date.
                    </p>
                  </EmptyState>
                ) : allAdjustments?.length === 0 ? (
                  <EmptyState title="No adjustments recorded yet">
                    <p>
                      Add the first standalone allowance, bonus, or advance for a
                      staff member.
                    </p>
                  </EmptyState>
                ) : (
                  <EmptyState title="No adjustments match these filters">
                    <p>Try another staff member or date range.</p>
                    <Button
                      onClick={() =>
                        changeFilter({ staffMemberId: '', from: '', to: '' })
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
                  cell: (adjustment) => (
                    <strong>{adjustment.staffMemberDisplayName}</strong>
                  ),
                },
                {
                  key: 'date',
                  heading: 'Effective date',
                  cell: (adjustment) => formatDate(adjustment.effectiveDate),
                },
                {
                  key: 'kind',
                  heading: 'Kind',
                  cell: (adjustment) => (
                    <Badge tone={KIND_TONES[adjustment.kind]}>
                      {adjustmentKindLabel(adjustment.kind)}
                    </Badge>
                  ),
                },
                {
                  key: 'amount',
                  heading: 'Amount',
                  numeric: true,
                  cell: (adjustment) => (
                    <strong
                      className={`adjustment-amount ${adjustment.kind === CompensationAdjustmentKind.ADVANCE ? 'deduction' : 'earning'}`}
                    >
                      {formatMoney(signedAdjustmentAmount(adjustment))}
                    </strong>
                  ),
                },
                {
                  key: 'description',
                  heading: 'Description',
                  cell: (adjustment) => (
                    <span className="adjustment-description">
                      {adjustment.description}
                    </span>
                  ),
                },
                {
                  key: 'actions',
                  label: 'Actions',
                  heading: <span className="sr-only">Actions</span>,
                  cell: (adjustment) => (
                    <div className="ui-row-actions">
                      <Button
                        aria-label={`Edit ${adjustment.description} for ${adjustment.staffMemberDisplayName}`}
                        onClick={() => openAdjustment(adjustment)}
                      >
                        Edit
                      </Button>
                      <Button
                        aria-label={`Delete ${adjustment.description} for ${adjustment.staffMemberDisplayName}`}
                        onClick={() => {
                          setNotice('');
                          setDeleteError('');
                          setDeleteTarget(adjustment);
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

      {(editing || adding) && (
        <AdjustmentDialog
          adjustment={editing}
          staff={staff}
          onClose={closeWindow}
          onSaved={reportSaved}
          onLate={onLate}
          onCheckList={onCheckList}
          onDenied={() => {
            closeWindow();
            setAccessDenied(true);
          }}
        />
      )}
      {deleteTarget && (
        <ConfirmDialog
          title="Delete adjustment?"
          action="Delete permanently"
          busy={deleting}
          error={deleteError}
          onConfirm={() => void confirmDelete()}
          onClose={() => setDeleteTarget(null)}
        >
          <p>This permanently deletes the item. There is no undo.</p>
          <dl className="adjustment-delete-details">
            <div>
              <dt>Staff member</dt>
              <dd>{deleteTarget.staffMemberDisplayName}</dd>
            </div>
            <div>
              <dt>Effective date</dt>
              <dd>{formatDate(deleteTarget.effectiveDate)}</dd>
            </div>
            <div>
              <dt>Kind</dt>
              <dd>{adjustmentKindLabel(deleteTarget.kind)}</dd>
            </div>
            <div>
              <dt>Description</dt>
              <dd>{deleteTarget.description}</dd>
            </div>
            <div>
              <dt>Amount</dt>
              <dd>{formatMoney(signedAdjustmentAmount(deleteTarget))}</dd>
            </div>
          </dl>
        </ConfirmDialog>
      )}
    </>
  );
}
