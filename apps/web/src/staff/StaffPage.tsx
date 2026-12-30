import { useEffect, useState } from 'react';
import type { StaffMember, StaffMemberListSort } from '@coffee-shop/shared';
import { isRefusal, saveFailure } from '../saving/save-failure';
import { Button } from '../ui/Button';
import { DataTable, EmptyState, type SortState } from '../ui/DataTable';
import { Field } from '../ui/Field';
import { FilterBar, ResultCount } from '../ui/FilterBar';
import { formatDate } from '../ui/format';
import { Icon } from '../ui/Icon';
import { Menu, type MenuItem } from '../ui/Menu';
import { Notice } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';
import { Panel } from '../ui/Panel';
import { Switch } from '../ui/Switch';
import { listStaffMembers, updateStaffMember } from './api';
import { CustomFieldsDialog } from './CustomFieldsDialog';
import { EmploymentDetailsDialog } from './EmploymentDetailsDialog';
import { EMPLOYMENT_TYPE_LABELS, MILESTONE_LABELS } from './employmentLabels';
import { StaffAccountDialog } from './StaffAccountDialog';
import { StaffCredentialDialog } from './StaffCredentialDialog';
import { StaffMemberDialog } from './StaffMemberDialog';
import './staff.css';

type ActiveFilter = 'all' | 'true' | 'false';

type OpenWindow =
  | { kind: 'member'; member: StaffMember | null }
  | { kind: 'account' | 'credentials' | 'employment'; member: StaffMember }
  | { kind: 'fields' };

function activeValue(filter: ActiveFilter): boolean | undefined {
  return filter === 'all' ? undefined : filter === 'true';
}

function rateNotConfirmed(startDates: string[]): string {
  if (startDates.length === 0) return '';
  return `The rate from ${startDates.map(formatDate).join(' or ')} is not confirmed. Open Employment details to check it.`;
}

export function StaffPage() {
  const [members, setMembers] = useState<StaffMember[]>([]);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>('all');
  const [sort, setSort] = useState<SortState<StaffMemberListSort>>({
    key: 'name',
    direction: 'asc',
  });
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [notice, setNotice] = useState('');
  const [warning, setWarning] = useState('');
  const [openWindow, setOpenWindow] = useState<OpenWindow | null>(null);
  const [updatingId, setUpdatingId] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    document.title = 'Staff · UCM Coffee Studio';
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedSearch(search.trim()),
      250,
    );
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let currentRequest = true;
    setLoading(true);
    setPageError('');

    void listStaffMembers({
      search: debouncedSearch || undefined,
      active: activeValue(activeFilter),
      sort: sort.key,
      direction: sort.direction,
    })
      .then((result) => {
        if (currentRequest) setMembers(result);
      })
      .catch(() => {
        if (currentRequest) {
          setPageError(
            'The staff roster could not be loaded. Refresh the page to try again.',
          );
        }
      })
      .finally(() => {
        if (currentRequest) setLoading(false);
      });

    return () => {
      currentRequest = false;
    };
  }, [activeFilter, debouncedSearch, refreshKey, sort]);

  function open(next: OpenWindow) {
    setNotice('');
    setWarning('');
    setOpenWindow(next);
  }

  function close() {
    setOpenWindow(null);
  }

  function reportSaved(message: string) {
    setOpenWindow(null);
    setNotice(message);
    setRefreshKey((key) => key + 1);
  }

  async function toggleActive(member: StaffMember) {
    if (updatingId) return;
    setUpdatingId(member.id);
    setPageError('');
    setNotice('');
    try {
      const updated = await updateStaffMember(member.id, {
        isActive: !member.isActive,
      });
      setMembers((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      setNotice(
        `${updated.displayName} is now ${
          updated.isActive ? 'active' : 'inactive'
        }.`,
      );
      setRefreshKey((key) => key + 1);
    } catch (error) {
      setPageError(
        isRefusal(error)
          ? saveFailure(error, 'staff status').text
          : `We could not confirm the new status of ${member.displayName}. Reload the page to see it.`,
      );
    } finally {
      setUpdatingId('');
    }
  }

  function moreActions(member: StaffMember): MenuItem[] {
    return [
      {
        label: 'Employment details',
        onSelect: () => open({ kind: 'employment', member }),
      },
      member.hasAccount
        ? {
            label: 'Replace password or PIN',
            onSelect: () => open({ kind: 'credentials', member }),
          }
        : member.isActive
          ? {
              label: 'Create login account',
              onSelect: () => open({ kind: 'account', member }),
            }
          : {
              label: 'Create login account',
              note: 'Activate staff to create an account',
            },
    ];
  }

  const hasMatchCriteria = Boolean(debouncedSearch) || activeFilter !== 'all';

  function clearCriteria() {
    setSearch('');
    setDebouncedSearch('');
    setActiveFilter('all');
  }

  return (
    <main className="ui-page staff-page">
      <PageHeader
        title="Staff"
        help="Manage names used to identify cashiers at the register."
        actions={
          <div className="ui-actions">
            <Button onClick={() => open({ kind: 'fields' })}>
              Employment fields
            </Button>
            <Button
              kind="primary"
              onClick={() => open({ kind: 'member', member: null })}
            >
              <Icon name="plus" />
              Add staff
            </Button>
          </div>
        }
      />

      {notice && <Notice tone="success" title={notice} />}
      {/* Focus, because the person can be far down the list. */}
      {warning && <Notice tone="warning" title={warning} takeFocus />}
      {pageError && <Notice tone="danger" title={pageError} />}

      <FilterBar
        label="Filter staff"
        actions={
          hasMatchCriteria && (
            <Button onClick={clearCriteria}>Clear search and filter</Button>
          )
        }
      >
        <Field id="staff-search" label="Search staff" className="is-search">
          {(control) => (
            <input
              {...control}
              type="search"
              autoComplete="off"
              placeholder="Search by name"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          )}
        </Field>
        <Field label="Status">
          {(control) => (
            <select
              {...control}
              value={activeFilter}
              onChange={(event) =>
                setActiveFilter(event.target.value as ActiveFilter)
              }
            >
              <option value="all">All</option>
              <option value="true">Active</option>
              <option value="false">Inactive</option>
            </select>
          )}
        </Field>
      </FilterBar>
      <ResultCount busy={loading && members.length > 0}>
        {loading && members.length === 0
          ? 'Loading staff'
          : `${members.length} ${
              members.length === 1 ? 'staff member' : 'staff members'
            } shown`}
      </ResultCount>

      <Panel>
        <DataTable<StaffMember, StaffMemberListSort>
          label="Staff roster"
          className="staff-table"
          stacked="tablet"
          rows={members}
          rowKey={(member) => member.id}
          sort={sort}
          onSort={setSort}
          loading={loading}
          empty={
            hasMatchCriteria ? (
              <EmptyState title="No staff match your search or filter">
                <p>
                  Clear the search or show all statuses to see more staff
                  members.
                </p>
                <Button onClick={clearCriteria}>Clear search and filter</Button>
              </EmptyState>
            ) : (
              <EmptyState title="No staff members yet">
                <p>
                  Add the first staff member so their name is ready for cashier
                  attribution.
                </p>
                <Button onClick={() => open({ kind: 'member', member: null })}>
                  Add staff
                </Button>
              </EmptyState>
            )
          }
          columns={[
            {
              key: 'name',
              heading: 'Name',
              sortable: true,
              cell: (member) => (
                <>
                  <strong>{member.displayName}</strong>
                  {member.hasAccount && (
                    <small>
                      Account: <span>{member.accountUsername}</span>
                    </small>
                  )}
                </>
              ),
            },
            {
              key: 'active',
              heading: 'Status',
              sortable: true,
              sortWords: ['Inactive first', 'Active first'],
              cell: (member) => (
                <div className="ui-switch-row">
                  <Switch
                    checked={member.isActive}
                    label={`${member.isActive ? 'Deactivate' : 'Activate'} ${member.displayName}`}
                    disabled={updatingId === member.id}
                    onChange={() => void toggleActive(member)}
                  />
                  <span>{member.isActive ? 'Active' : 'Inactive'}</span>
                </div>
              ),
            },
            {
              key: 'type',
              heading: 'Type',
              cell: (member) =>
                member.employmentType
                  ? EMPLOYMENT_TYPE_LABELS[member.employmentType]
                  : '—',
            },
            {
              key: 'milestone',
              heading: 'Next milestone',
              cell: (member) =>
                member.nextMilestone ? (
                  <>
                    {MILESTONE_LABELS[member.nextMilestone.kind]}
                    <small>{formatDate(member.nextMilestone.date)}</small>
                  </>
                ) : (
                  '—'
                ),
            },
            {
              key: 'actions',
              heading: <span className="sr-only">Actions</span>,
              label: 'Actions',
              cell: (member) => (
                <div className="ui-row-actions">
                  <Button
                    aria-label={`Edit ${member.displayName}`}
                    onClick={() => open({ kind: 'member', member })}
                  >
                    Edit
                  </Button>
                  <Menu
                    label={`More actions for ${member.displayName}`}
                    items={moreActions(member)}
                  />
                </div>
              ),
            },
          ]}
        />
      </Panel>

      {openWindow?.kind === 'member' && (
        <StaffMemberDialog
          member={openWindow.member}
          onClose={close}
          onSaved={reportSaved}
        />
      )}
      {openWindow?.kind === 'account' && (
        <StaffAccountDialog
          member={openWindow.member}
          onClose={(created) => {
            if (created) {
              reportSaved(
                `${openWindow.member.displayName}'s login account was created.`,
              );
            } else close();
          }}
        />
      )}
      {openWindow?.kind === 'credentials' && (
        <StaffCredentialDialog
          member={openWindow.member}
          onClose={(changed) => {
            close();
            if (changed) {
              setNotice(
                `${openWindow.member.displayName}'s password or PIN was updated.`,
              );
            }
          }}
          onUpdated={(updated) =>
            setMembers((current) =>
              current.map((item) => (item.id === updated.id ? updated : item)),
            )
          }
        />
      )}
      {openWindow?.kind === 'employment' && (
        <EmploymentDetailsDialog
          member={openWindow.member}
          onClose={(ratesInDoubt) => {
            close();
            setWarning(rateNotConfirmed(ratesInDoubt));
            // Part of it can be saved by now.
            setRefreshKey((key) => key + 1);
          }}
          onSaved={(ratesInDoubt) => {
            const saved = `${openWindow.member.displayName}'s employment details were saved.`;
            const warning = rateNotConfirmed(ratesInDoubt);
            reportSaved(warning ? '' : saved);
            setWarning(warning && `${saved} ${warning}`);
          }}
        />
      )}
      {openWindow?.kind === 'fields' && <CustomFieldsDialog onClose={close} />}
    </main>
  );
}
