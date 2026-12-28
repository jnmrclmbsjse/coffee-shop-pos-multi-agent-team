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
} from '../compensation/api';
import { cutoffContaining } from '../compensation/domain';
import { shopDate } from '../reporting/format';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { formatDate, formatMoney } from '../ui/format';
import {
  answerDrawerSalary,
  confirmDrawerSalary,
  DrawerSalaryApiError,
  listDrawerSalaries,
} from './api';
import { changeText, nearbyText, periodText } from './drawer-salary-text';
import './drawer-salary.css';

type Question =
  | { kind: 'confirm' | 'not-salary'; entry: UnconfirmedDrawerSalary }
  | { kind: 'cancel' | 'keep'; entry: ChangedDrawerSalary };

/** Net pay by person and period. `null` when it could not be loaded. */
type Pay = Record<string, number | null>;

const payKey = (entry: UnconfirmedDrawerSalary) =>
  `${entry.staffMemberId} ${cutoffContaining(entry.businessDate).from}`;

/**
 * Salary that staff took from the drawer and the owner has not answered yet. It
 * draws nothing when nothing waits.
 */
export function DrawerSalary({
  payVersion = 0,
  onPayChanged,
}: {
  /** Raise it when pay changed on another part of the page. */
  payVersion?: number;
  /** An Advance was added or cancelled here. */
  onPayChanged?: () => void;
}) {
  const titleId = useId();
  const [entries, setEntries] = useState<DrawerSalaryEntry[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [pay, setPay] = useState<Pay>({});
  const [question, setQuestion] = useState<Question | null>(null);
  const [message, setMessage] = useState<{ text: string; failed: boolean }>();
  const messageRef = useRef<HTMLParagraphElement>(null);
  const requestIds = useRef(new Map<string, string>());
  const newestLoad = useRef(0);

  const load = useCallback(async () => {
    const thisLoad = (newestLoad.current += 1);
    const isNewest = () => thisLoad === newestLoad.current;
    let loaded: DrawerSalaryEntry[];
    try {
      loaded = await listDrawerSalaries();
    } catch {
      if (isNewest()) setLoadFailed(true);
      return;
    }
    if (!isNewest()) return;
    setLoadFailed(false);
    setEntries(loaded);

    const groups = new Map(
      loaded.flatMap((entry) =>
        entry.status === 'UNCONFIRMED' ? [[payKey(entry), entry]] : [],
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
    void load();
    return () => {
      newestLoad.current += 1;
    };
  }, [load, payVersion]);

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
        return `${amount} counts as already paid to ${entry.staffMemberName}. It is in Adjustments as an Advance.`;
      }
      case 'not-salary':
        await answerDrawerSalary(entry.id, {
          answer: DrawerSalaryAnswer.NOT_SALARY,
        });
        return `${amount} is off the list. Pay did not change.`;
      case 'keep':
        await answerDrawerSalary(entry.id, {
          answer: DrawerSalaryAnswer.KEEP_ADVANCE,
        });
        return `${advanceName(entry)} stays. Pay did not change.`;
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
        return `${advanceName(entry)} is cancelled.`;
    }
  }

  function finish(asked: Question, text: string, failed: boolean) {
    // The server answered, so this ID has done its work.
    requestIds.current.delete(asked.entry.id);
    setQuestion(null);
    setMessage({ text, failed });
    void load();
    if (asked.kind === 'confirm' || asked.kind === 'cancel') onPayChanged?.();
  }

  const changed = entries.filter((entry) => entry.status === 'CHANGED');
  const unconfirmed = entries.filter((entry) => entry.status === 'UNCONFIRMED');
  const groups = new Map<string, UnconfirmedDrawerSalary[]>();
  for (const entry of unconfirmed) {
    const key = payKey(entry);
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }

  if (entries.length === 0 && !loadFailed && !message) return null;

  return (
    <section className="drawer-salary" aria-labelledby={titleId}>
      <header>
        <h2 id={titleId}>Taken from the drawer</h2>
        {changed.length > 0 && (
          <Badge tone="danger">
            {changed.length} changed after you confirmed
          </Badge>
        )}
        {unconfirmed.length > 0 && (
          <Badge tone="warning">{unconfirmed.length} not confirmed yet</Badge>
        )}
      </header>

      {message && (
        <p
          ref={messageRef}
          tabIndex={-1}
          className={`drawer-salary-message${message.failed ? ' is-failed' : ''}`}
          role={message.failed ? 'alert' : undefined}
        >
          {message.text}
        </p>
      )}
      {loadFailed && (
        <div className="drawer-salary-message is-failed" role="alert">
          <span>Could not check the money taken from the drawer.</span>
          <Button onClick={() => void load()}>Try again</Button>
        </div>
      )}

      {changed.length > 0 && (
        <ul>
          {changed.map((entry) => (
            <li key={entry.id}>
              <div className="drawer-salary-text">
                <strong>{changeText(entry)}</strong>
                <EntryDetails entry={entry} />
                <p>
                  {entry.confirmed.staffMemberName} still has an Advance of{' '}
                  {formatMoney(entry.advance.amountCents)}. Nothing changes until
                  you choose.
                </p>
              </div>
              <div className="drawer-salary-actions">
                <Button
                  aria-label={`Keep ${advanceName(entry, 'the')}`}
                  onClick={() => ask({ kind: 'keep', entry })}
                >
                  Keep {formatMoney(entry.advance.amountCents)}
                </Button>
                <Button
                  aria-label={`Cancel ${advanceName(entry, 'the')}`}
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
          pay={pay[key]}
          onAsk={(kind, entry) => ask({ kind, entry })}
        />
      ))}

      {question && (
        <QuestionDialog
          question={question}
          pay={
            question.kind === 'confirm' ? pay[payKey(question.entry)] : undefined
          }
          send={() => send(question)}
          onAnswered={(text, failed) => finish(question, text, failed)}
          onClose={(mayBeSaved) => {
            setQuestion(null);
            if (!mayBeSaved) return;
            void load();
            onPayChanged?.();
          }}
          messageRef={messageRef}
        />
      )}
    </section>
  );
}

function advanceName(entry: ChangedDrawerSalary, article: 'The' | 'the' = 'The') {
  return `${article} Advance of ${formatMoney(entry.advance.amountCents)} for ${entry.confirmed.staffMemberName}`;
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
  const period = `Pay for ${periodText(businessDate)}`;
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
          return (
            <li key={entry.id}>
              <div className="drawer-salary-text">
                <strong>{formatMoney(entry.amountCents)}</strong>
                <EntryDetails entry={entry} />
                {entry.nearbyAdvances.length > 0 && (
                  <p className="drawer-salary-warning">{nearbyText(entry)}</p>
                )}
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

function QuestionDialog({
  question,
  pay,
  send,
  onAnswered,
  onClose,
  messageRef,
}: {
  question: Question;
  pay: number | null | undefined;
  send: () => Promise<string>;
  onAnswered: (text: string, failed: boolean) => void;
  onClose: (mayBeSaved: boolean) => void;
  messageRef: RefObject<HTMLElement | null>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mayBeSaved, setMayBeSaved] = useState(false);
  const { title, action, back = 'Cancel' } = questionWords(question);
  const close = () => onClose(mayBeSaved);

  async function answer() {
    setBusy(true);
    setError('');
    try {
      onAnswered(await send(), false);
    } catch (problem) {
      const refused =
        (problem instanceof DrawerSalaryApiError ||
          problem instanceof CompensationApiError) &&
        problem.status < 500;
      // The entry is not what this window says, so there is nothing to retry.
      if (refused && (problem.status === 409 || problem.status === 404)) {
        onAnswered(problem.message || 'Not saved. Check the list.', true);
        return;
      }
      setBusy(false);
      setMayBeSaved((earlier) => earlier || !refused);
      setError(
        refused
          ? problem.message || 'Not saved. Try again.'
          : `No answer from the server. Try again.${question.kind === 'confirm' ? ' The money is never counted twice.' : ''}`,
      );
    }
  }

  return (
    <Dialog
      title={title}
      busy={busy}
      onClose={close}
      returnFocusRef={messageRef}
      actions={
        <>
          <Button busy={busy} onClick={close}>
            {back}
          </Button>
          <Button
            kind={question.kind === 'cancel' ? 'danger' : 'primary'}
            busy={busy}
            onClick={() => void answer()}
          >
            {action}
          </Button>
        </>
      }
    >
      <QuestionText question={question} pay={pay} />
      {error && (
        <p className="drawer-salary-message is-failed" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

function questionWords({ kind, entry }: Question): {
  title: string;
  action: string;
  back?: string;
} {
  const amount = formatMoney(entry.amountCents);
  switch (kind) {
    case 'confirm':
      return {
        title: `Count ${amount} as already paid to ${entry.staffMemberName}?`,
        action: 'Confirm',
      };
    case 'not-salary':
      return { title: `Take ${amount} off this list?`, action: 'Not salary' };
    case 'keep': {
      const kept = formatMoney(entry.advance.amountCents);
      return { title: `Keep the Advance of ${kept}?`, action: `Keep ${kept}` };
    }
    case 'cancel':
      return {
        title: `Cancel the Advance of ${formatMoney(entry.advance.amountCents)}?`,
        action: 'Cancel the Advance',
        back: 'Go back',
      };
  }
}

function QuestionText({
  question: { kind, entry },
  pay,
}: {
  question: Question;
  pay: number | null | undefined;
}) {
  const amount = formatMoney(entry.amountCents);
  switch (kind) {
    case 'confirm':
      return (
        <div className="drawer-salary-question">
          <p>
            The pay for {periodText(entry.businessDate)} goes down by {amount}
            {typeof pay === 'number' &&
              `, from ${formatMoney(pay)} to ${formatMoney(pay - entry.amountCents)}`}
            .
          </p>
          {entry.nearbyAdvances.length > 0 && (
            <p className="drawer-salary-warning">{nearbyText(entry)}</p>
          )}
          {cutoffContaining(entry.businessDate).to < shopDate() && (
            <p>
              This pay period has ended. If {entry.staffMemberName} was already
              paid for it, the payslip no longer matches what was paid. To take
              the money off a later pay, choose Not salary here and add an
              Advance with a later date in Adjustments.
            </p>
          )}
        </div>
      );
    case 'not-salary':
      return (
        <div className="drawer-salary-question">
          <p>
            {entry.staffMemberName}, {formatDate(entry.businessDate)}. Pay does
            not change, and the drawer entry stays as it is. You cannot bring it
            back to this list.
          </p>
          <p>If it was salary after all, add an Advance in Adjustments.</p>
        </div>
      );
    case 'keep':
      return (
        <div className="drawer-salary-question">
          <p>
            {changeText(entry)} Pay does not change, and this message goes away.
          </p>
        </div>
      );
    case 'cancel':
      return (
        <div className="drawer-salary-question">
          <p>
            The pay of {entry.confirmed.staffMemberName} for{' '}
            {periodText(entry.advance.effectiveDate)} goes up by{' '}
            {formatMoney(entry.advance.amountCents)}.{' '}
            {entry.staffMemberId === null
              ? 'The drawer entry is no longer salary, so there is nothing to confirm after that.'
              : `The drawer entry comes back to this list with ${amount} for ${entry.staffMemberName}, so you can confirm it.`}
          </p>
        </div>
      );
  }
}
