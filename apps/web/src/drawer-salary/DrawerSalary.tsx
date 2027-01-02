import {
  CompensationAdjustmentKind,
  DrawerSalaryAnswer,
  type ChangedDrawerSalary,
  type DrawerSalaryEntry,
  type UnconfirmedDrawerSalary,
} from '@coffee-shop/shared';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  CompensationApiError,
  deleteCompensationAdjustment,
  getPayslip,
  listCompensationAdjustments,
  listCompensationEntries,
} from '../compensation/api';
import { cutoffContaining } from '../compensation/domain';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Loading, Notice } from '../ui/Notice';
import { formatDate, formatMoney } from '../ui/format';
import {
  answerDrawerSalary,
  confirmDrawerSalary,
  listDrawerSalaries,
} from './api';
import {
  changeAdvice,
  changeText,
  nearbyText,
  periodHasEnded,
  periodText,
} from './drawer-salary-text';
import { QuestionDialog, type Question } from './QuestionDialog';
import './drawer-salary.css';

const NOTICE_TONE = { done: 'success', check: 'warning', failed: 'danger' };

/** How many entries show before "Show all". */
const SHORT_LIST = 5;

/**
 * Net pay by person and period. `null` when it could not be loaded, missing
 * while it is being checked.
 */
type Pay = Record<string, number | null>;

const payKey = (staffMemberId: string, date: string) =>
  `${staffMemberId} ${cutoffContaining(date).from}`;
const payKeyOf = (entry: UnconfirmedDrawerSalary) =>
  payKey(entry.staffMemberId, entry.businessDate);

interface Message {
  text: string;
  tone: 'done' | 'check' | 'failed';
  canRetry?: boolean;
  /** The save can still arrive, so the next load looks again. */
  isWaiting?: boolean;
  /** The entry that this message calls already paid. */
  confirmed?: UnconfirmedDrawerSalary;
  /** The Advance that was found for it after a lost answer. */
  advanceId?: string;
}

/** The daily record for the day of a confirmed entry. */
interface DayRecord {
  entry: UnconfirmedDrawerSalary;
  state: 'checking' | 'exists' | 'missing' | 'unknown';
}

const isWindowOpen = () =>
  document.querySelector('[aria-modal="true"]') !== null;

const dayKey = ({ staffMemberId, businessDate }: UnconfirmedDrawerSalary) =>
  `${staffMemberId} ${businessDate}`;

/** Asks the server, because the lists on the page can be filtered or old. */
async function findRecord({
  staffMemberId,
  businessDate,
}: UnconfirmedDrawerSalary): Promise<DayRecord['state']> {
  try {
    const found = await listCompensationEntries({
      staffMemberId,
      from: businessDate,
      to: businessDate,
    });
    return found.length > 0 ? 'exists' : 'missing';
  } catch {
    return 'unknown';
  }
}

/**
 * Salary that staff took from the drawer and the owner has not answered yet. It
 * draws nothing when nothing waits.
 */
export function DrawerSalary({
  payVersion = 0,
  tab,
  onAsk,
  onPayChanged,
  onAddRecord,
  onEntriesChange,
  pageHeadingRef,
}: {
  /** Raise it when pay changed on another part of the page. */
  payVersion?: number;
  /** The tab on show. After a change of tab, no form opens by itself. */
  tab?: string;
  /** A question opens, so older answers on the page are done. */
  onAsk?: () => void;
  /** An Advance was added or cancelled here. */
  onPayChanged?: () => void;
  /** Opens the form for the daily record of this person and day. */
  onAddRecord?: (entry: UnconfirmedDrawerSalary) => void;
  /** `null` when the list could not be loaded even once. */
  onEntriesChange?: (entries: DrawerSalaryEntry[] | null) => void;
  /** Takes the focus when "Try again" finds that nothing waits. */
  pageHeadingRef?: RefObject<HTMLElement | null>;
}) {
  const titleId = useId();
  const [entries, setEntries] = useState<DrawerSalaryEntry[]>([]);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [pay, setPay] = useState<Pay>({});
  const [question, setQuestion] = useState<Question | null>(null);
  const [message, setMessage] = useState<Message>();
  const [records, setRecords] = useState<DayRecord[]>([]);
  const [showAll, setShowAll] = useState(false);
  /** Goes up when the button that was pressed is gone. */
  const [goneButtons, setGoneButtons] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const messageRef = useRef<HTMLDivElement>(null);
  const requestIds = useRef(new Map<string, string>());
  /** A question whose answer was lost. The next load tells what happened. */
  const unsure = useRef<Question | null>(null);
  const newestLoad = useRef(0);
  /** The form may open by itself: nothing else was asked or opened since. */
  const mayOpenForm = useRef(false);
  const [formFor, setFormFor] = useState<{ entry: UnconfirmedDrawerSalary }>();
  /** How often each person and day was checked. Only the newest check counts. */
  const checks = useRef(new Map<string, number>());
  /** Advances that already belong to an entry that was confirmed here. */
  const ownAdvances = useRef(new Set<string>());
  const openEntryId = useRef<string>(undefined);
  useEffect(() => {
    openEntryId.current = question?.entry.id;
  }, [question]);

  const checkRecord = useCallback(async ({ entry, state }: DayRecord) => {
    const key = dayKey(entry);
    const thisCheck = (checks.current.get(key) ?? 0) + 1;
    checks.current.set(key, thisCheck);
    const now = await findRecord(entry);
    if (checks.current.get(key) !== thisCheck) return;
    setRecords((current) =>
      current.flatMap((other) => {
        if (dayKey(other.entry) !== key) return [other];
        if (state === 'checking') return [{ entry, state: now }];
        if (now === 'unknown') return [other];
        // It was missing, and somebody added it.
        return now === 'exists' && state !== 'exists' ? [] : [{ entry, state: now }];
      }),
    );
    if (state === 'checking' && now === 'missing') setFormFor({ entry });
  }, []);

  const startRecord = useCallback(
    (entry: UnconfirmedDrawerSalary) => {
      const record: DayRecord = { entry, state: 'checking' };
      setRecords((current) => [
        ...current.filter((other) => dayKey(other.entry) !== dayKey(entry)),
        record,
      ]);
      void checkRecord(record);
    },
    [checkRecord],
  );

  const load = useCallback(async (isRetry = false) => {
    const thisLoad = (newestLoad.current += 1);
    const isNewest = () => thisLoad === newestLoad.current;
    const asked = unsure.current;
    let loaded: DrawerSalaryEntry[];
    try {
      loaded = await listDrawerSalaries();
    } catch {
      if (!isNewest()) return;
      setLoadFailed(true);
      if (asked) {
        mayOpenForm.current = false;
        setMessage(couldNotCheck(asked));
      }
      return;
    }
    if (!isNewest()) return;
    setLoadedOnce(true);
    setLoadFailed(false);
    setEntries(loaded);
    // The owner deleted the Advance, so nothing here counts as paid.
    const isBack = (entry?: UnconfirmedDrawerSalary) =>
      loaded.some(({ id, status }) => id === entry?.id && status === 'UNCONFIRMED');
    setMessage((current) => (isBack(current?.confirmed) ? undefined : current));
    setRecords((current) => current.filter(({ entry }) => !isBack(entry)));
    if (isRetry && !asked) setGoneButtons((count) => count + 1);
    // An entry can come back later, and that is a new request. The open window
    // may still wait for the answer to its save.
    for (const id of requestIds.current.keys()) {
      if (id !== openEntryId.current && !loaded.some((entry) => entry.id === id)) {
        requestIds.current.delete(id);
      }
    }

    if (asked) {
      const result = await afterLostAnswer(
        asked,
        loaded,
        ownAdvances.current,
      ).catch(() => null);
      if (!isNewest()) return;
      if (result && !result.isWaiting) unsure.current = null;
      // The form must not open long after the question.
      if (!result || result.isWaiting) mayOpenForm.current = false;
      if (result?.advanceId) ownAdvances.current.add(result.advanceId);
      // The same message again would take the focus again.
      setMessage((current) =>
        current?.isWaiting && result?.isWaiting
          ? current
          : (result ?? couldNotCheck(asked)),
      );
      if (result?.confirmed) startRecord(result.confirmed);
    }

    const groups = new Map(
      loaded.flatMap((entry) =>
        entry.status === 'UNCONFIRMED' ? [[payKeyOf(entry), entry]] : [],
      ),
    );
    const amounts = await Promise.all(
      [...groups].map(async ([key, entry]) => {
        const net = await getPayslip({
          staffMemberId: entry.staffMemberId,
          ...cutoffContaining(entry.businessDate),
        }).then(
          (payslip) => payslip.netPayableCents,
          () => null,
        );
        return [key, net] as const;
      }),
    );
    if (isNewest()) setPay(Object.fromEntries(amounts));
  }, [startRecord]);

  useEffect(() => {
    setPay({});
    void load();
    return () => {
      newestLoad.current += 1;
    };
  }, [load, payVersion]);

  // Somebody can have added or deleted a record on another part of the page.
  useEffect(() => {
    for (const record of records) void checkRecord(record);
  }, [payVersion]);

  useLayoutEffect(() => {
    mayOpenForm.current = false;
  }, [tab]);

  useEffect(() => {
    if (
      formFor &&
      mayOpenForm.current &&
      !isWindowOpen()
    ) {
      onAddRecord?.(formFor.entry);
    }
  }, [formFor]);

  const neverLoaded = loadFailed && !loadedOnce;
  useEffect(
    () => onEntriesChange?.(neverLoaded ? null : entries),
    [entries, neverLoaded, onEntriesChange],
  );

  useEffect(() => {
    if (goneButtons > 0) {
      (headingRef.current ?? pageHeadingRef?.current)?.focus();
    }
  }, [goneButtons, pageHeadingRef]);

  // After the window gave the focus back to a button that may be gone.
  useEffect(() => {
    if (message && !question && !isWindowOpen()) messageRef.current?.focus();
  }, [message]);

  function ask(next: Question) {
    mayOpenForm.current = false;
    unsure.current = null;
    onAsk?.();
    setMessage(undefined);
    setRecords((current) => current.filter(({ state }) => state !== 'exists'));
    setQuestion(next);
  }

  async function send({ kind, entry }: Question): Promise<string> {
    const amount = formatMoney(entry.amountCents);
    switch (kind) {
      case 'confirm': {
        const requestId =
          requestIds.current.get(entry.id) ?? globalThis.crypto.randomUUID();
        requestIds.current.set(entry.id, requestId);
        const advance = await confirmDrawerSalary(entry.id, {
          clientGeneratedId: requestId,
        });
        ownAdvances.current.add(advance.id);
        return confirmedText(entry);
      }
      case 'not-salary':
        await answerDrawerSalary(entry.id, {
          answer: DrawerSalaryAnswer.NOT_SALARY,
        });
        return `${amount} for ${entry.staffMemberName} is off the list. It was not taken off the pay.`;
      case 'keep':
        await answerDrawerSalary(entry.id, {
          answer: DrawerSalaryAnswer.KEEP_ADVANCE,
        });
        return `The ${advanceName(entry)} stays. Pay did not change.`;
      case 'cancel':
        await deleteCompensationAdjustment(entry.advance.id).catch(
          (error: unknown) => {
            // Cancelled already, by an earlier try or in Adjustments.
            if (error instanceof CompensationApiError && error.status === 404) {
              return;
            }
            throw error;
          },
        );
        return `The ${advanceName(entry)} is cancelled.`;
    }
  }

  /** Forgets the pay that this answer may have changed, and loads again. */
  function reloadAfter({ kind, entry }: Question) {
    if (kind === 'confirm' || kind === 'cancel') {
      const key =
        entry.status === 'UNCONFIRMED'
          ? payKeyOf(entry)
          : payKey(entry.advance.staffMemberId, entry.advance.effectiveDate);
      setPay((current) => {
        const others = { ...current };
        delete others[key];
        return others;
      });
      onPayChanged?.();
    }
    void load();
  }

  function finish(asked: Question, text: string, failed: boolean) {
    // The server answered, so this ID has done its work.
    requestIds.current.delete(asked.entry.id);
    unsure.current = null;
    setQuestion(null);
    const isConfirmed = asked.kind === 'confirm' && !failed;
    setMessage({
      text,
      tone: failed ? 'failed' : 'done',
      confirmed: isConfirmed ? asked.entry : undefined,
    });
    if (!failed) {
      setEntries((current) => current.filter(({ id }) => id !== asked.entry.id));
    }
    reloadAfter(asked);
    if (isConfirmed) {
      mayOpenForm.current = true;
      startRecord(asked.entry);
    }
  }

  function close(asked: Question, mayBeSaved: boolean) {
    setQuestion(null);
    if (!mayBeSaved) return;
    unsure.current = asked;
    mayOpenForm.current = true;
    reloadAfter(asked);
  }

  if (!loadedOnce && !loadFailed) {
    return <Loading label="Checking the drawer…" />;
  }
  if (
    entries.length === 0 &&
    !loadFailed &&
    !message &&
    !question &&
    records.length === 0
  ) {
    return null;
  }

  const changed = entries.filter((entry) => entry.status === 'CHANGED');
  const unconfirmed = entries.filter((entry) => entry.status === 'UNCONFIRMED');
  const needsLook = records.some(
    ({ state }) => state === 'missing' || state === 'unknown',
  );
  const tone =
    needsLook && message?.tone !== 'failed' ? 'check' : (message?.tone ?? 'done');
  const limit = showAll ? entries.length : SHORT_LIST;
  const groups = new Map<string, UnconfirmedDrawerSalary[]>();
  for (const entry of unconfirmed.slice(0, Math.max(0, limit - changed.length))) {
    const key = payKeyOf(entry);
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }

  return (
    <section className="ui-panel drawer-salary" aria-labelledby={titleId}>
      <header className="ui-panel-head">
        <div>
          <h2 id={titleId} ref={headingRef} tabIndex={-1}>Salary taken from the drawer</h2>
          <p>
            Confirm takes the amount off that person&apos;s pay. Until then, pay
            does not change.
          </p>
        </div>
        <div className="drawer-salary-badges">
          {changed.length > 0 && (
            <Badge tone="danger">
              {changed.length} changed after you confirmed
            </Badge>
          )}
          {unconfirmed.length > 0 && (
            <Badge tone="warning">{unconfirmed.length} not confirmed yet</Badge>
          )}
        </div>
      </header>

      {(message || records.length > 0) && (
        <div
          ref={messageRef}
          tabIndex={-1}
          className={`ui-notice drawer-salary-message is-${NOTICE_TONE[tone]}${records.length > 0 ? ' has-records' : ''}`}
          role={tone === 'failed' ? 'alert' : undefined}
        >
          <Icon name={tone === 'done' ? 'check' : 'alert'} />
          {message?.text}
          {message?.canRetry && (
            <Button
              onClick={() => {
                mayOpenForm.current = true;
                void load(true);
              }}
            >
              Try again
            </Button>
          )}
          {records.map(({ entry, state }) => (
            <div
              key={dayKey(entry)}
              className="drawer-salary-record"
            >
              <p role="status">{recordText(entry, state)}</p>
              {(state === 'missing' || state === 'unknown') && (
                <>
                  <Button
                    aria-label={`Add daily record for ${entry.staffMemberName}, ${formatDate(entry.businessDate)}`}
                    onClick={() => onAddRecord?.(entry)}
                  >
                    Add daily record
                  </Button>
                  <Button
                    aria-label={`Not needed: daily record for ${entry.staffMemberName}, ${formatDate(entry.businessDate)}`}
                    onClick={() => {
                      setRecords((current) =>
                        current.filter((other) => other.entry !== entry),
                      );
                      setGoneButtons((count) => count + 1);
                    }}
                  >
                    Not needed
                  </Button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      {loadFailed && !message?.canRetry && (
        <Notice
          tone="danger"
          title="Could not check the money taken from the drawer."
        >
          <Button onClick={() => void load(true)}>Try again</Button>
        </Notice>
      )}

      {changed.length > 0 && (
        <ul>
          {changed.slice(0, limit).map((entry) => (
            <li key={entry.id}>
              <div className="drawer-salary-text">
                <strong>{changeText(entry)}</strong>
                <EntryDetails entry={entry} />
                <p>{changeAdvice(entry)}</p>
              </div>
              <div className="drawer-salary-actions">
                <Button
                  aria-label={`Keep ${formatMoney(entry.advance.amountCents)}, the Advance for ${entry.confirmed.staffMemberName}`}
                  onClick={() => ask({ kind: 'keep', entry })}
                >
                  Keep {formatMoney(entry.advance.amountCents)}
                </Button>
                <Button
                  aria-label={`Cancel the ${advanceName(entry)}`}
                  onClick={() => ask({ kind: 'cancel', entry })}
                >
                  Cancel the Advance
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {[...groups].map(([key, group]) => (
        <PersonEntries
          key={key}
          entries={group}
          // After a failed load, nothing is on its way.
          pay={loadFailed && pay[key] === undefined ? null : pay[key]}
          onAsk={(kind, entry) => ask({ kind, entry })}
        />
      ))}

      {entries.length > SHORT_LIST && (
        <div className="drawer-salary-more">
          <Button onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Show fewer' : `Show all ${entries.length}`}
          </Button>
        </div>
      )}

      {question && (
        <QuestionDialog
          question={question}
          pay={
            question.kind === 'confirm'
              ? pay[payKeyOf(question.entry)]
              : undefined
          }
          send={() => send(question)}
          onAnswered={(text, failed) => finish(question, text, failed)}
          onClose={(mayBeSaved) => close(question, mayBeSaved)}
        />
      )}
    </section>
  );
}

function advanceName(entry: ChangedDrawerSalary) {
  return `Advance of ${formatMoney(entry.advance.amountCents)} for ${entry.confirmed.staffMemberName}`;
}

function confirmedText(entry: UnconfirmedDrawerSalary) {
  return `${formatMoney(entry.amountCents)} counts as already paid to ${entry.staffMemberName}. It is in Adjustments as an Advance, dated ${formatDate(entry.businessDate)}.`;
}

function recordText(
  { staffMemberName, businessDate }: UnconfirmedDrawerSalary,
  state: DayRecord['state'],
): string {
  const day = formatDate(businessDate);
  switch (state) {
    case 'checking':
      return `Checking the daily record of ${staffMemberName} for ${day}…`;
    case 'exists':
      return `${staffMemberName} already has a daily record for ${day}.`;
    case 'missing':
      return `${staffMemberName} has no daily record for ${day}. If ${staffMemberName} worked that day, add it so the pay counts.`;
    case 'unknown':
      return `Could not check if ${staffMemberName} has a daily record for ${day}. Look in Daily records for that date. If there is none and ${staffMemberName} worked that day, add it.`;
  }
}

function askedAbout({ entry }: Question): string {
  return entry.status === 'UNCONFIRMED'
    ? `${formatMoney(entry.amountCents)} for ${entry.staffMemberName}`
    : `The changed entry for ${entry.confirmed.staffMemberName}`;
}

function couldNotCheck(asked: Question): Message {
  const what = askedAbout(asked).replace(/^The/, 'the');
  return {
    text: `Could not check if ${what} was saved. Try again.`,
    tone: 'failed',
    canRetry: true,
  };
}

/**
 * The entry can be gone for another reason, so this says "cancelled" or "counts
 * as already paid" only after a look at the Advances, and never "saved".
 */
async function afterLostAnswer(
  asked: Question,
  loaded: DrawerSalaryEntry[],
  ownAdvances: ReadonlySet<string>,
): Promise<Message> {
  const what = askedAbout(asked);
  const waits = loaded.some(
    ({ id, status }) => id === asked.entry.id && status === asked.entry.status,
  );
  if (waits) {
    // The save can still arrive after this list was read.
    return {
      text: `${what} is still waiting. Try again.`,
      tone: 'check',
      isWaiting: true,
    };
  }
  if (asked.kind === 'cancel') {
    const { advance } = asked.entry;
    const there = await listCompensationAdjustments({
      staffMemberId: advance.staffMemberId,
    });
    if (!there.some(({ id }) => id === advance.id)) {
      const next = loaded.find(({ id }) => id === asked.entry.id);
      const waiting = next
        ? ` ${formatMoney(next.amountCents)} is waiting below.`
        : '';
      return {
        text: `The ${advanceName(asked.entry)} is cancelled.${waiting}`,
        tone: 'done',
      };
    }
  }
  if (asked.kind === 'confirm') {
    const { entry } = asked;
    const advances = await listCompensationAdjustments({
      staffMemberId: entry.staffMemberId,
      from: entry.businessDate,
      to: entry.businessDate,
    });
    // The API does not say which entry an Advance is for.
    const own = advances.find(
      (advance) =>
        advance.kind === CompensationAdjustmentKind.ADVANCE &&
        advance.amountCents === entry.amountCents &&
        advance.description.startsWith('From the drawer') &&
        !ownAdvances.has(advance.id) &&
        !entry.nearbyAdvances.some(({ id }) => id === advance.id),
    );
    if (own) {
      return {
        text: confirmedText(entry),
        tone: 'done',
        confirmed: entry,
        advanceId: own.id,
      };
    }
  }
  const check = {
    confirm: 'to see if it was saved',
    'not-salary': `for an Advance dated ${formatDate(asked.entry.businessDate)}. If there is none, it was not taken off the pay`,
    cancel: 'to see if the Advance is still there',
    keep: 'to see if the Advance is still there',
  }[asked.kind];
  return {
    text: `${what} is no longer waiting. Check Adjustments ${check}.`,
    tone: 'check',
  };
}

function EntryDetails({ entry }: { entry: DrawerSalaryEntry }) {
  return (
    <p className="drawer-salary-details">
      <span>{formatDate(entry.businessDate)}</span>
      {entry.recordedByName && <span>recorded by {entry.recordedByName}</span>}
      {entry.description && <span>“{entry.description}”</span>}
      {entry.dayIsOpen && <Badge>Day still open</Badge>}
    </p>
  );
}

function PersonEntries({
  entries,
  pay,
  onAsk,
}: {
  entries: UnconfirmedDrawerSalary[];
  pay: number | null | undefined;
  onAsk: (kind: 'confirm' | 'not-salary', entry: UnconfirmedDrawerSalary) => void;
}) {
  const nameId = useId();
  const { staffMemberName, staffMemberIsActive, businessDate } = entries[0]!;
  const period = `${periodHasEnded(businessDate) ? 'Pay' : 'Pay so far'} for ${periodText(businessDate)}`;
  return (
    <div className="drawer-salary-person" role="group" aria-labelledby={nameId}>
      <div className="drawer-salary-person-head">
        <h3 id={nameId}>
          {staffMemberName}
          {!staffMemberIsActive && ' (No longer active)'}
        </h3>
        <p>
          {pay === undefined
            ? `${period}: checking…`
            : pay === null
              ? `${period} could not be loaded.`
              : `${period}: ${formatMoney(pay)}`}
        </p>
      </div>
      <ul>
        {entries.map((entry) => {
          const name = `${formatMoney(entry.amountCents)} for ${staffMemberName}, ${formatDate(entry.businessDate)}`;
          const nearby = nearbyText(entry);
          return (
            <li key={entry.id}>
              <div className="drawer-salary-text">
                <strong>{formatMoney(entry.amountCents)}</strong>
                <EntryDetails entry={entry} />
                {nearby && <p className="drawer-salary-warning">{nearby}</p>}
              </div>
              <div className="drawer-salary-actions">
                <Button
                  aria-label={`Not salary: ${name}`}
                  onClick={() => onAsk('not-salary', entry)}
                >
                  Not salary
                </Button>
                <Button
                  kind="primary"
                  aria-label={`Confirm ${name}`}
                  onClick={() => onAsk('confirm', entry)}
                >
                  Confirm
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
