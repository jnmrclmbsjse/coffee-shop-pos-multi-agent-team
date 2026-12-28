import {
  JournalSuggestionKind,
  type JournalDeposit,
  type JournalLedgerBalance,
  type JournalMissingDay,
  type JournalWithdrawal,
} from '@coffee-shop/shared';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { gcashSources, shortfallText } from '../gcash/bulk-total';
import { WithdrawalsToDo, useWithdrawalsToDo } from '../gcash/WithdrawalsToDo';
import type { SaveFailure } from '../saving/save-failure';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { DataTable, EmptyState } from '../ui/DataTable';
import { Dialog } from '../ui/Dialog';
import { formatDate, formatMoney } from '../ui/format';
import { Icon } from '../ui/Icon';
import { Loading, Notice } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';
import { Panel } from '../ui/Panel';
import { Tabs, useTab } from '../ui/Tabs';
import {
  confirmLeave,
  DELETING_WARNING,
  useLeaveWarning,
} from '../ui/use-leave-warning';
import {
  deleteJournalDeposit,
  deleteJournalWithdrawal,
  getJournalLedger,
  journalErrorText,
  listJournalLedgers,
  listJournalMissingDays,
  type JournalLedgerDetail,
} from './api';
import { BulkAddPanel, MissingDaysFailure } from './BulkAddPanel';
import { refusalOf } from './domain';
import { EntryDialog, type EntryTarget } from './EntryDialog';
import { LedgerDialog } from './LedgerDialog';
import { SuggestionSettingsDialog } from './SuggestionSettingsDialog';
import './journal.css';

type DeleteTarget =
  | { kind: 'deposit'; entry: JournalDeposit }
  | { kind: 'withdrawal'; entry: JournalWithdrawal };

type Activity = { date: string; recordedAt: string } & (
  | DeleteTarget
  | { kind: 'outstanding'; day: JournalMissingDay }
);

const SAVED = 'Saved, but this page could not be loaded again';
const DELETED = 'Done, but this page could not be loaded again';
const NOT_CONFIRMED = 'This page could not be loaded again';

/** Named after its ledger, so one ledger's days never show under another. */
interface MissingDays {
  ledgerId: string;
  days: JournalMissingDay[] | null;
  error: string;
}

/** After a save the ledger can be newer than the list of missing days. */
function withoutRecorded(
  days: JournalMissingDay[] | null,
  detail: JournalLedgerDetail | null,
): JournalMissingDay[] | null {
  if (!days || !detail) return days;
  const recorded = new Set(detail.deposits.map((entry) => entry.businessDate));
  return days.some((day) => recorded.has(day.businessDate))
    ? days.filter((day) => !recorded.has(day.businessDate))
    : days;
}

function activityRows(
  detail: JournalLedgerDetail | null,
  missingDays: JournalMissingDay[] | null,
): Activity[] {
  if (!detail) return [];
  return [
    // Outstanding closed days come from the server's missing-days list, so a day
    // the server did not return is simply absent, never a locally derived row.
    ...(missingDays ?? []).map(
      (day): Activity => ({
        kind: 'outstanding',
        date: day.businessDate,
        recordedAt: '',
        day,
      }),
    ),
    ...detail.deposits.map(
      (entry): Activity => ({
        kind: 'deposit',
        date: entry.businessDate,
        recordedAt: entry.recordedAt,
        entry,
      }),
    ),
    ...detail.withdrawals.map(
      (entry): Activity => ({
        kind: 'withdrawal',
        date: entry.withdrawnOn,
        recordedAt: entry.recordedAt,
        entry,
      }),
    ),
  ].sort(
    (left, right) =>
      right.date.localeCompare(left.date) ||
      right.recordedAt.localeCompare(left.recordedAt),
  );
}

interface LeftMessage extends SaveFailure {
  tone: 'success' | 'danger';
  /** The entry that the closed window was for. */
  of: EntryTarget | DeleteTarget;
}

export function JournalPage() {
  const [tab, setTab, [params, update]] = useTab(['activity', 'bulk']);
  const [ledgers, setLedgers] = useState<JournalLedgerBalance[]>([]);
  // The address names the ledger. An unknown one opens the first.
  const askedLedgerId = params.get('ledger');
  const selectedLedgerId =
    (ledgers.find((ledger) => ledger.id === askedLedgerId) ?? ledgers[0])?.id ??
    '';
  const [detail, setDetail] = useState<JournalLedgerDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [detailRequest, setDetailRequest] = useState(0);
  const [missing, setMissing] = useState<MissingDays | null>(null);
  const [missingDaysLoading, setMissingDaysLoading] = useState(false);
  const [missingDaysRequest, setMissingDaysRequest] = useState(0);
  const [pageError, setPageError] = useState('');
  /** The title of the message, or empty when the page is up to date. */
  const [refreshFailed, setRefreshFailed] = useState('');
  const [deleteDoubt, setDeleteDoubt] = useState(false);
  /**
   * About entries of other ledgers, whose window Back or Forward closed. One for
   * each window. A failure stays until the person dismisses it.
   */
  const [left, setLeft] = useState<LeftMessage[]>([]);
  /** What `left` gets if that happens to the window that is open now. */
  const doubtRef = useRef<LeftMessage | null>(null);
  const [notice, setNotice] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** `null` inside means adding a ledger. */
  const [ledgerWindow, setLedgerWindow] = useState<{
    ledger: JournalLedgerBalance | null;
  } | null>(null);
  const [entryTarget, setEntryTarget] = useState<EntryTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleting, setDeleting] = useState(false);
  useLeaveWarning(deleting, DELETING_WARNING);
  const [deleteError, setDeleteError] = useState('');
  const deleteTargetRef = useRef(deleteTarget);
  deleteTargetRef.current = deleteTarget;
  /** The newest refresh. An older one that ends later changes nothing. */
  const refreshRef = useRef(0);
  /**
   * What to say when this page cannot show a save yet. Empty when none waits. A
   * newer refresh takes this over.
   */
  const refreshOwedRef = useRef('');
  const listRef = useRef({ asked: 0, shown: 0 });
  const workspaceHeadingRef = useRef<HTMLHeadingElement>(null);
  const selectedLedgerIdRef = useRef('');
  selectedLedgerIdRef.current = selectedLedgerId;

  /** The newest word about a window takes the place of its earlier one. */
  function say(message: LeftMessage) {
    setLeft((all) => [...all.filter(({ of }) => of !== message.of), message]);
  }

  // Only Back and Forward can change the ledger while a window is open. What is
  // typed for one ledger must not be saved in another.
  const shownLedgerId = useRef(selectedLedgerId);
  useLayoutEffect(() => {
    const before = shownLedgerId.current;
    shownLedgerId.current = selectedLedgerId;
    if (!before || before === selectedLedgerId) return;
    if (doubtRef.current) say(doubtRef.current);
    doubtRef.current = null;
    setEntryTarget(null);
    setDeleteTarget(null);
    setSettingsOpen(false);
    setLedgerWindow((current) => (current?.ledger ? null : current));
  }, [selectedLedgerId]);

  const ownMissing = missing?.ledgerId === selectedLedgerId ? missing : null;
  const missingDays = useMemo(
    () => withoutRecorded(ownMissing?.days ?? null, detail),
    [detail, ownMissing?.days],
  );
  const todo = useWithdrawalsToDo(selectedLedgerId, missingDays);
  const activity = useMemo(
    () => activityRows(detail, missingDays),
    [detail, missingDays],
  );
  const selectedLedger =
    ledgers.find((ledger) => ledger.id === selectedLedgerId) ?? null;
  const hasRate =
    selectedLedger !== null &&
    selectedLedger.suggestionKind !== JournalSuggestionKind.NONE &&
    selectedLedger.suggestionKind !== JournalSuggestionKind.ONLINE_SALES;

  /** An answer older than the list on screen would drop a ledger just added. */
  async function refreshLedgerList() {
    const asked = ++listRef.current.asked;
    const next = await listJournalLedgers();
    if (asked < listRef.current.shown) return;
    listRef.current.shown = asked;
    setLedgers(next);
  }

  async function loadLedgers(preferredId?: string) {
    setLoading(true);
    setPageError('');
    try {
      await refreshLedgerList();
      if (preferredId) update({ ledger: preferredId });
    } catch {
      setPageError('Check the connection and try again.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    document.title = 'Journal · UCM Coffee Studio';
    void loadLedgers();
  }, []);

  useEffect(() => {
    if (!selectedLedgerId) {
      setDetail(null);
      return;
    }
    let current = true;
    setDetailLoading(true);
    setDetailError('');
    void getJournalLedger(selectedLedgerId)
      .then((nextDetail) => {
        if (current) setDetail(nextDetail);
      })
      .catch(() => {
        if (current) {
          setDetailError('Check the connection and try again.');
          setDetail(null);
        }
      })
      .finally(() => {
        if (current) setDetailLoading(false);
      });
    return () => {
      current = false;
    };
  }, [detailRequest, selectedLedgerId]);

  useEffect(() => {
    if (!selectedLedgerId) return;
    let current = true;
    setMissingDaysLoading(true);
    void listJournalMissingDays(selectedLedgerId)
      .then((days) => {
        if (current) {
          setMissing({ ledgerId: selectedLedgerId, days, error: '' });
        }
      })
      .catch(() => {
        if (current) {
          showMissingDaysError(selectedLedgerId);
        }
      })
      .finally(() => {
        if (current) setMissingDaysLoading(false);
      });
    return () => {
      current = false;
    };
  }, [missingDaysRequest, selectedLedgerId]);

  /** The days on screen stay, and the typed amounts with them. */
  function showMissingDaysError(ledgerId: string) {
    if (ledgerId !== selectedLedgerIdRef.current) return;
    setMissing((shown) => ({
      ledgerId,
      days: shown?.ledgerId === ledgerId ? shown.days : null,
      error:
        'Closed business days could not be loaded. Check the connection and try again.',
    }));
  }

  function refreshMissingDays() {
    setMissingDaysRequest((request) => request + 1);
  }

  /** A failure here never says that a save failed. */
  async function refreshSelectedLedger(onFailure?: () => void) {
    const id = selectedLedgerId;
    const refresh = ++refreshRef.current;
    try {
      const [nextDetail] = await Promise.all([
        getJournalLedger(id),
        refreshLedgerList(),
      ]);
      if (refresh !== refreshRef.current) return;
      refreshOwedRef.current = '';
      setRefreshFailed('');
      // Another ledger may have been chosen while this was on its way.
      if (selectedLedgerIdRef.current === id) setDetail(nextDetail);
      // Recorded-ness has changed, so which days are still missing has too.
      refreshMissingDays();
    } catch {
      if (refresh !== refreshRef.current) return;
      setMissingDaysLoading(false);
      setRefreshFailed(refreshOwedRef.current);
      onFailure?.();
    }
    // The button that opened the window can be on a row that is now gone.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        workspaceHeadingRef.current?.focus();
      }
    });
  }

  /** The ledger too: its deposits decide which days are missing. */
  function refreshList() {
    setMissingDaysLoading(true);
    void refreshSelectedLedger(() => showMissingDaysError(selectedLedgerId));
  }

  function reportSaved(message: string, failedTitle = SAVED) {
    setNotice(message);
    refreshOwedRef.current = failedTitle;
    void refreshSelectedLedger();
  }

  /** The list can show whether a save without an answer was saved. */
  function checkAfterDoubt() {
    refreshOwedRef.current ||= NOT_CONFIRMED;
    void refreshSelectedLedger();
  }

  function openWindow(open: () => void) {
    setNotice('');
    setDeleteDoubt(false);
    setLeft((all) => all.filter(({ tone }) => tone === 'danger'));
    open();
  }

  function closeEntry() {
    doubtRef.current = null;
    setEntryTarget(null);
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      if (deleteTarget.kind === 'deposit') {
        await deleteJournalDeposit(deleteTarget.entry.id);
      } else {
        await deleteJournalWithdrawal(deleteTarget.entry.id);
      }
      setDeleteTarget(null);
      reportSaved(
        `${deleteTarget.kind === 'deposit' ? 'Deposit' : 'Withdrawal'} was deleted.`,
        DELETED,
      );
    } catch (error) {
      if (!refusalOf(error)) {
        setDeleteTarget(null);
        setDeleteDoubt(true);
        checkAfterDoubt();
        return;
      }
      const text = journalErrorText(
        error,
        'The Journal entry could not be deleted. Try again.',
      );
      if (deleteTargetRef.current === deleteTarget) setDeleteError(text);
      else
        say({ of: deleteTarget, tone: 'danger', title: 'Entry not deleted', text });
    } finally {
      setDeleting(false);
    }
  }

  return (
    <main className="ui-page">
      <PageHeader
        title="Journal"
        help="Track set-aside funds across closed business days."
        actions={
          <div className="ui-actions">
            <Button onClick={() => setHelpOpen(true)}>Help</Button>
            {selectedLedger && (
              <Button onClick={() => openWindow(() => setSettingsOpen(true))}>
                Suggestion settings
              </Button>
            )}
            <Button
              kind="primary"
              onClick={() => {
                // A new ledger takes the page, and Bulk add with it.
                if (confirmLeave())
                  openWindow(() => setLedgerWindow({ ledger: null }));
              }}
            >
              <Icon name="plus" />
              Add ledger
            </Button>
          </div>
        }
      />

      {notice && <Notice tone="success" title={notice} />}
      <WithdrawalsToDo
        todo={todo}
        isWindowOpen={Boolean(
          ledgerWindow ||
            entryTarget ||
            deleteTarget ||
            settingsOpen ||
            helpOpen,
        )}
        onDone={() =>
          workspaceHeadingRef.current?.focus({ preventScroll: true })
        }
      />
      {left.map((message, index) => (
        <Notice key={index} tone={message.tone} title={message.title}>
          <p>{message.text}</p>
          <div>
            <Button
              onClick={() =>
                setLeft((all) => all.filter((one) => one !== message))
              }
            >
              Dismiss
            </Button>
          </div>
        </Notice>
      ))}
      {deleteDoubt && (
        <Notice
          tone="danger"
          title="We could not confirm that this entry was deleted. Check the list before you try again."
        />
      )}
      {refreshFailed && (
        <Notice tone="danger" title={refreshFailed}>
          <p>The balance and activity below may be out of date.</p>
          <Button onClick={() => void refreshSelectedLedger()}>Try again</Button>
        </Notice>
      )}
      {pageError && (
        <Notice tone="danger" title="Journal could not be loaded">
          <p>{pageError}</p>
          <Button onClick={() => void loadLedgers()}>
            Try again
          </Button>
        </Notice>
      )}

      {loading && ledgers.length === 0 ? (
        <Loading label="Loading Journal…" />
      ) : ledgers.length === 0 ? (
        !pageError && (
          <Panel>
            <EmptyState title="No ledgers yet">
              <p>Add a ledger to begin recording deposits and withdrawals.</p>
            </EmptyState>
          </Panel>
        )
      ) : (
        <div className="journal-layout">
          <Panel
            title="Ledgers"
            help={`${ledgers.length} ${ledgers.length === 1 ? 'ledger' : 'ledgers'}`}
          >
            <div className="journal-ledger-list">
              {ledgers.map((ledger) => (
                <button
                  className="journal-ledger-row"
                  type="button"
                  aria-current={
                    ledger.id === selectedLedgerId ? 'true' : undefined
                  }
                  key={ledger.id}
                  onClick={() => {
                    if (ledger.id !== selectedLedgerId && !confirmLeave())
                      return;
                    setNotice('');
                    setRefreshFailed('');
                    setDeleteDoubt(false);
                    update({ ledger: ledger.id });
                  }}
                >
                  <span>
                    <strong>{ledger.name}</strong>
                    <small>From {formatDate(ledger.startDate)}</small>
                  </span>
                  <Balance cents={ledger.balanceCents} />
                </button>
              ))}
            </div>
          </Panel>

          <div className="ui-page-stack">
            {detailError ? (
              <Notice tone="danger" title="Ledger could not be loaded">
                <p>{detailError}</p>
                <Button
                  onClick={() => setDetailRequest((request) => request + 1)}
                >
                  Try again
                </Button>
              </Notice>
            ) : detailLoading || !detail || detail.id !== selectedLedgerId ? (
              <Loading label="Loading ledger…" />
            ) : (
              <>
                <section
                  className="ui-panel journal-summary"
                  aria-labelledby="journal-workspace-title"
                >
                  <div>
                    <h2
                      id="journal-workspace-title"
                      ref={workspaceHeadingRef}
                      tabIndex={-1}
                    >
                      {detail.name}
                    </h2>
                    <p>Started {formatDate(detail.startDate)}</p>
                    <Button
                      onClick={() =>
                        openWindow(() => setLedgerWindow({ ledger: detail }))
                      }
                    >
                      Change start date
                    </Button>
                  </div>
                  <dl className="journal-balance" aria-live="polite">
                    <dt>Current balance</dt>
                    <dd
                      className={
                        detail.balanceCents < 0 ? 'is-negative' : undefined
                      }
                    >
                      {formatMoney(detail.balanceCents)}
                    </dd>
                    <dd className="journal-balance-note">
                      {detail.balanceCents < 0
                        ? 'Negative balance'
                        : `Starting balance ${formatMoney(detail.startingBalanceCents)}`}
                    </dd>
                  </dl>
                </section>

                <Tabs
                  label="Journal sections"
                  tabs={[
                    { value: 'activity', label: 'Activity' },
                    { value: 'bulk', label: 'Bulk add' },
                  ]}
                  value={tab}
                  onChange={(next) => {
                    if (next === tab || confirmLeave()) setTab(next);
                  }}
                />

                {tab === 'bulk' ? (
                  <BulkAddPanel
                    ledgerId={detail.id}
                    ledgerName={detail.name}
                    startDate={detail.startDate}
                    days={missingDays}
                    loading={missingDaysLoading}
                    loadError={ownMissing?.error ?? ''}
                    onRefresh={refreshList}
                    onSaved={(savedCount, shortDays) => {
                      todo.add(shortDays);
                      reportSaved(
                        `${savedCount} ${savedCount === 1 ? 'deposit was' : 'deposits were'} recorded.`,
                      );
                    }}
                    onUnconfirmed={todo.addUnconfirmed}
                  />
                ) : (
                  <>
                    {ownMissing?.error && (
                      <MissingDaysFailure
                        message={ownMissing.error}
                        onRetry={refreshList}
                      />
                    )}
                    <Panel
                      title="Activity"
                      help={`${activity.length} ${
                        activity.length === 1
                          ? 'record or outstanding day'
                          : 'records and outstanding days'
                      }, newest first.`}
                      actions={
                        <div className="ui-actions journal-toolbar">
                          <Button
                            onClick={() =>
                              openWindow(() =>
                                setEntryTarget({ kind: 'withdrawal' }),
                              )
                            }
                          >
                            Record withdrawal
                          </Button>
                          <Button
                            kind="primary"
                            onClick={() =>
                              openWindow(() =>
                                setEntryTarget({ kind: 'deposit' }),
                              )
                            }
                          >
                            Record deposit
                          </Button>
                        </div>
                      }
                    >
                      {activity.length === 0 && missingDays === null ? (
                        !ownMissing?.error && (
                          <Loading label="Loading business days…" />
                        )
                      ) : (
                        <ActivityTable
                          ledgerName={detail.name}
                          rows={activity}
                          onRecord={(date) =>
                            openWindow(() =>
                              setEntryTarget({ kind: 'deposit', date }),
                            )
                          }
                          onEdit={(target) =>
                            openWindow(() => setEntryTarget(target))
                          }
                          onDelete={(target) =>
                            openWindow(() => {
                              setDeleteError('');
                              setDeleteTarget(target);
                            })
                          }
                        />
                      )}
                    </Panel>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {helpOpen && <JournalHelp onClose={() => setHelpOpen(false)} />}

      {ledgerWindow && (
        <LedgerDialog
          ledger={ledgerWindow.ledger}
          onClose={() => setLedgerWindow(null)}
          onSaved={(saved) => {
            setLedgerWindow(null);
            if (ledgerWindow.ledger) {
              reportSaved(
                `${saved.name} now starts ${formatDate(saved.startDate)}. Closed days before it are no longer outstanding.`,
              );
            } else {
              setNotice(`${saved.name} ledger was added.`);
              void loadLedgers(saved.id);
            }
          }}
        />
      )}

      {entryTarget && detail && (
        <EntryDialog
          ledger={detail}
          target={entryTarget}
          missingDays={missingDays}
          onClose={closeEntry}
          onSaved={(message, shortDays) => {
            closeEntry();
            todo.add(shortDays);
            reportSaved(message);
          }}
          onCheckList={(unconfirmed) => {
            todo.addUnconfirmed(unconfirmed);
            checkAfterDoubt();
          }}
          onDoubt={(problem) => {
            doubtRef.current = { of: entryTarget, tone: 'danger', ...problem };
          }}
          onLate={(tone, result) => {
            say({ of: entryTarget, tone, ...result });
            void refreshSelectedLedger();
          }}
        />
      )}

      {settingsOpen && selectedLedger && (
        <SuggestionSettingsDialog
          ledger={selectedLedger}
          onClose={() => setSettingsOpen(false)}
          onSaved={(ledgerName) => {
            setSettingsOpen(false);
            // The saved kind and the suggestions both come from the server.
            reportSaved(
              hasRate
                ? `${ledgerName} suggestion settings were saved. They apply to business days from today onward; earlier days keep the suggestion in force on the day itself.`
                : `${ledgerName} suggestion settings were saved. They apply to every closed day without a deposit.`,
            );
          }}
        />
      )}

      {deleteTarget && (
        <ConfirmDialog
          title={`Delete ${deleteTarget.kind}?`}
          action={`Delete ${deleteTarget.kind}`}
          cancel={`Keep ${deleteTarget.kind}`}
          busy={deleting}
          error={deleteError}
          onConfirm={() => void confirmDelete()}
          onClose={() => setDeleteTarget(null)}
        >
          <p>
            {deleteTarget.kind === 'deposit'
              ? `Deleting this deposit makes ${formatDate(deleteTarget.entry.businessDate)} un-recorded again.`
              : 'This withdrawal will be removed from the ledger balance.'}
          </p>
          <p>
            <strong>{formatMoney(deleteTarget.entry.amountCents)}</strong>
          </p>
        </ConfirmDialog>
      )}
    </main>
  );
}

function Balance({ cents }: { cents: number }) {
  return (
    <span className={`num${cents < 0 ? ' is-negative' : ''}`}>
      {formatMoney(cents)}
      {cents < 0 && <small>Negative</small>}
    </span>
  );
}

function ActivityTable({
  ledgerName,
  rows,
  onRecord,
  onEdit,
  onDelete,
}: {
  ledgerName: string;
  rows: Activity[];
  onRecord: (date: string) => void;
  onEdit: (target: EntryTarget) => void;
  onDelete: (target: DeleteTarget) => void;
}) {
  return (
    <DataTable<Activity>
      label={`${ledgerName} ledger activity`}
      className="journal-activity-table"
      stacked
      rows={rows}
      rowKey={(row) =>
        row.kind === 'outstanding'
          ? `outstanding-${row.date}`
          : `${row.kind}-${row.entry.id}`
      }
      empty={
        <EmptyState title="No activity yet">
          <p>Record a deposit or withdrawal to begin this ledger.</p>
        </EmptyState>
      }
      columns={[
        {
          key: 'date',
          heading: 'Date',
          cell: (row) => (
            <span className="journal-date">{formatDate(row.date)}</span>
          ),
        },
        {
          key: 'type',
          heading: 'Entry',
          cell: (row) =>
            row.kind === 'outstanding' ? (
              <>
                <Badge tone="warning">Outstanding day</Badge>
                <small>
                  Needs review ·{' '}
                  <span>
                    {gcashSources(row.day) ??
                      `Gross ${formatMoney(row.day.grossSalesCents)}`}
                  </span>
                </small>
                {shortfallText(row.day) && (
                  <small className="gcash-shortfall">
                    {shortfallText(row.day)} Record a withdrawal for it.
                  </small>
                )}
              </>
            ) : (
              <>
                {row.kind === 'deposit' ? (
                  <Badge tone="success">Deposit</Badge>
                ) : (
                  <Badge>Withdrawal</Badge>
                )}
                <small className="journal-note">
                  {row.kind === 'deposit'
                    ? 'Recorded in ledger'
                    : 'Saved withdrawal'}{' '}
                  · <span>{row.entry.note ?? 'No note'}</span>
                </small>
              </>
            ),
        },
        {
          key: 'amount',
          heading: 'Amount',
          numeric: true,
          cell: (row) =>
            row.kind === 'outstanding' ? (
              <>
                <span className="journal-quiet">Not recorded</span>
                {row.day.suggestedAmountCents === null ? (
                  <small>No suggestion available</small>
                ) : (
                  <small className="journal-suggested">
                    {formatMoney(row.day.suggestedAmountCents)} suggested, not
                    saved
                  </small>
                )}
              </>
            ) : (
              <>
                {formatMoney(
                  row.kind === 'withdrawal'
                    ? -row.entry.amountCents
                    : row.entry.amountCents,
                )}
                {row.kind === 'deposit' && row.entry.amountCents === 0 && (
                  <small className="journal-zero-label">
                    Saved ₱0.00 deposit
                  </small>
                )}
              </>
            ),
        },
        {
          key: 'actions',
          heading: <span className="sr-only">Actions</span>,
          label: 'Actions',
          cell: (row) => (
            <div className="ui-row-actions">
              {row.kind === 'outstanding' ? (
                <Button
                  aria-label={`Record deposit for ${formatDate(row.date)}`}
                  onClick={() => onRecord(row.date)}
                >
                  Record
                </Button>
              ) : (
                <>
                  <Button
                    aria-label={`Edit ${row.kind} from ${formatDate(row.date)}`}
                    onClick={() => onEdit(row)}
                  >
                    Edit
                  </Button>
                  <Button
                    aria-label={`Delete ${row.kind} from ${formatDate(row.date)}`}
                    onClick={() => onDelete(row)}
                  >
                    Delete
                  </Button>
                </>
              )}
            </div>
          ),
        },
      ]}
    />
  );
}

function JournalHelp({ onClose }: { onClose: () => void }) {
  return (
    <Dialog
      title="Recording status"
      description="What the words on this page mean."
      onClose={onClose}
      actions={
        <Button kind="primary" onClick={onClose}>
          Done
        </Button>
      }
    >
      <dl className="journal-help">
        <div>
          <dt>A saved ₱0.00 deposit</dt>
          <dd>
            A real deposit. Its business day is recorded in this ledger and is
            no longer outstanding.
          </dd>
        </div>
        <div>
          <dt>A ₱0.00 suggestion</dt>
          <dd>
            A real suggestion, offered when the day’s gross is below the
            threshold. For GCash, it means that no more came in than went out.
            Nothing is recorded until it is saved.
          </dd>
        </div>
        <div>
          <dt>No suggestion at all</dt>
          <dd>
            A fully manual ledger suggests nothing. That is not the same as a
            suggestion of ₱0.00.
          </dd>
        </div>
        <div>
          <dt>An open business day</dt>
          <dd>
            Not eligible for a deposit, carries no suggestion, and is absent
            from Bulk add.
          </dd>
        </div>
      </dl>
    </Dialog>
  );
}
