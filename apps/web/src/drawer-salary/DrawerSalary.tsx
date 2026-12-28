import {
  DrawerSalaryAnswer,
  type ChangedDrawerSalary,
  type DrawerSalaryEntry,
  type UnconfirmedDrawerSalary,
} from '@coffee-shop/shared';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  CompensationApiError,
  deleteCompensationAdjustment,
  getPayslip,
  listCompensationAdjustments,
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
}

/**
 * Salary that staff took from the drawer and the owner has not answered yet. It
 * draws nothing when nothing waits.
 */
export function DrawerSalary({
  payVersion = 0,
  onPayChanged,
  onEntriesChange,
  pageHeadingRef,
}: {
  /** Raise it when pay changed on another part of the page. */
  payVersion?: number;
  /** An Advance was added or cancelled here. */
  onPayChanged?: () => void;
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
  const [showAll, setShowAll] = useState(false);
  const [retries, setRetries] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const messageRef = useRef<HTMLDivElement>(null);
  const requestIds = useRef(new Map<string, string>());
  /** A question whose answer was lost. The next load tells what happened. */
  const unsure = useRef<Question | null>(null);
  const newestLoad = useRef(0);
  const openEntryId = useRef<string>(undefined);
  useEffect(() => {
    openEntryId.current = question?.entry.id;
  }, [question]);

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
      if (asked) setMessage(couldNotCheck(asked));
      return;
    }
    if (!isNewest()) return;
    setLoadedOnce(true);
    setLoadFailed(false);
    setEntries(loaded);
    if (isRetry && !asked) setRetries((count) => count + 1);
    // An entry can come back later, and that is a new request. The open window
    // may still wait for the answer to its save.
    for (const id of requestIds.current.keys()) {
      if (id !== openEntryId.current && !loaded.some((entry) => entry.id === id)) {
        requestIds.current.delete(id);
      }
    }

    if (asked) {
      const result = await afterLostAnswer(asked, loaded).catch(() => null);
      if (!isNewest()) return;
      if (result) unsure.current = null;
      setMessage(result ?? couldNotCheck(asked));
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
  }, []);

  useEffect(() => {
    setPay({});
    void load();
    return () => {
      newestLoad.current += 1;
    };
  }, [load, payVersion]);

  const neverLoaded = loadFailed && !loadedOnce;
  useEffect(
    () => onEntriesChange?.(neverLoaded ? null : entries),
    [entries, neverLoaded, onEntriesChange],
  );

  // The "Try again" button is gone by now.
  useEffect(() => {
    if (retries > 0) (headingRef.current ?? pageHeadingRef?.current)?.focus();
  }, [retries, pageHeadingRef]);

  // After the window gave the focus back to a button that may be gone.
  useEffect(() => {
    if (message && !question) messageRef.current?.focus();
  }, [message]);

  function ask(next: Question) {
    setMessage(undefined);
    setQuestion(next);
  }

  async function send({ kind, entry }: Question): Promise<string> {
    const amount = formatMoney(entry.amountCents);
    switch (kind) {
      case 'confirm': {
        const requestId =
          requestIds.current.get(entry.id) ?? globalThis.crypto.randomUUID();
        requestIds.current.set(entry.id, requestId);
        await confirmDrawerSalary(entry.id, { clientGeneratedId: requestId });
        return `${amount} counts as already paid to ${entry.staffMemberName}. It is in Adjustments as an Advance, dated ${formatDate(entry.businessDate)}.`;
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
    setMessage({ text, tone: failed ? 'failed' : 'done' });
    if (!failed) {
      setEntries((current) => current.filter(({ id }) => id !== asked.entry.id));
    }
    reloadAfter(asked);
  }

  function close(asked: Question, mayBeSaved: boolean) {
    setQuestion(null);
    if (!mayBeSaved) return;
    unsure.current = asked;
    reloadAfter(asked);
  }

  if (!loadedOnce && !loadFailed) {
    return <Loading label="Checking the drawer…" />;
  }
  if (entries.length === 0 && !loadFailed && !message && !question) return null;

  const changed = entries.filter((entry) => entry.status === 'CHANGED');
  const unconfirmed = entries.filter((entry) => entry.status === 'UNCONFIRMED');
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

      {message && (
        <div
          ref={messageRef}
          tabIndex={-1}
          className={`ui-notice drawer-salary-message is-${NOTICE_TONE[message.tone]}`}
          role={message.tone === 'failed' ? 'alert' : undefined}
        >
          <Icon name={message.tone === 'done' ? 'check' : 'alert'} />
          {message.text}
          {message.canRetry && (
            <Button onClick={() => void load(true)}>Try again</Button>
          )}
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
 * The entry can be gone for another reason, so this says "cancelled" only after
 * a look at the Advances, and never "saved".
 */
async function afterLostAnswer(
  asked: Question,
  loaded: DrawerSalaryEntry[],
): Promise<Message> {
  const what = askedAbout(asked);
  const waits = loaded.some(
    ({ id, status }) => id === asked.entry.id && status === asked.entry.status,
  );
  if (waits) {
    // The save can still arrive after this list was read.
    return { text: `${what} is still waiting. Try again.`, tone: 'check' };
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
