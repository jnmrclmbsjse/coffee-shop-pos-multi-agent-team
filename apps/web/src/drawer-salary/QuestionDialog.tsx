import type {
  ChangedDrawerSalary,
  UnconfirmedDrawerSalary,
} from '@coffee-shop/shared';
import { useState } from 'react';
import { CompensationApiError } from '../compensation/api';
import { Button, type ButtonKind } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { formatDate, formatMoney } from '../ui/format';
import { DrawerSalaryApiError } from './api';
import {
  changeText,
  nearbyText,
  periodHasEnded,
  periodText,
} from './drawer-salary-text';

export type Question =
  | { kind: 'confirm' | 'not-salary'; entry: UnconfirmedDrawerSalary }
  | { kind: 'cancel' | 'keep'; entry: ChangedDrawerSalary };

/** On a phone, the second tap of a double tap lands on the window's button. */
const DOUBLE_TAP_MS = 500;

export function QuestionDialog({
  question,
  pay,
  send,
  onAnswered,
  onClose,
}: {
  question: Question;
  /** Net pay for the period. Missing while it is not known. */
  pay: number | null | undefined;
  send: () => Promise<string>;
  onAnswered: (text: string, failed: boolean) => void;
  onClose: (mayBeSaved: boolean) => void;
}) {
  const [openedAt] = useState(() => performance.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mayBeSaved, setMayBeSaved] = useState(false);
  const { title, action, kind, back = 'Cancel' } = questionWords(question);
  const close = () => onClose(mayBeSaved);

  async function answer() {
    if (performance.now() - openedAt < DOUBLE_TAP_MS) return;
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
      actions={
        <>
          <Button busy={busy} onClick={close}>
            {back}
          </Button>
          <Button kind={kind} busy={busy} onClick={() => void answer()}>
            {action}
          </Button>
        </>
      }
    >
      <div className="drawer-salary-question">
        <QuestionText question={question} pay={pay} />
      </div>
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
  kind: ButtonKind;
  back?: string;
} {
  const amount = formatMoney(entry.amountCents);
  switch (kind) {
    case 'confirm':
      return {
        title: `Count ${amount} as already paid to ${entry.staffMemberName}?`,
        action: 'Confirm',
        kind: 'primary',
      };
    case 'not-salary':
      return {
        title: `Not salary: ${amount} for ${entry.staffMemberName}?`,
        action: 'Not salary',
        kind: 'danger',
      };
    case 'keep': {
      const kept = formatMoney(entry.advance.amountCents);
      return {
        title: `Keep the Advance of ${kept}?`,
        action: `Keep ${kept}`,
        kind: 'primary',
      };
    }
    case 'cancel':
      return {
        title: `Cancel the Advance of ${formatMoney(entry.advance.amountCents)}?`,
        action: 'Cancel the Advance',
        kind: 'danger',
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
  switch (kind) {
    case 'confirm':
      return <ConfirmText entry={entry} pay={pay} />;
    case 'not-salary':
      return (
        <p>
          {formatDate(entry.businessDate)}. The {formatMoney(entry.amountCents)}{' '}
          will not be taken off {entry.staffMemberName}&apos;s pay. You cannot
          bring it back to this list. If it was salary after all, add an Advance
          in Adjustments.
        </p>
      );
    case 'keep':
      return (
        <>
          <p>{takenText(entry)}</p>
          <p>
            {changeText(entry)} Pay does not change, and this message goes away.
          </p>
        </>
      );
    case 'cancel':
      return (
        <>
          <p>{takenText(entry)}</p>
          <p>
            The pay of {entry.confirmed.staffMemberName} for{' '}
            {periodText(entry.advance.effectiveDate)} goes up by{' '}
            {formatMoney(entry.advance.amountCents)}.{' '}
            {entry.staffMemberId === null
              ? 'The drawer entry is no longer salary, so there is nothing to confirm after that.'
              : `The drawer entry comes back to this list with ${formatMoney(entry.amountCents)} for ${entry.staffMemberName}, so you can confirm it.`}
          </p>
        </>
      );
  }
}

function ConfirmText({
  entry,
  pay,
}: {
  entry: UnconfirmedDrawerSalary;
  pay: number | null | undefined;
}) {
  const { amountCents, businessDate, staffMemberName } = entry;
  const amount = formatMoney(amountCents);
  const ended = periodHasEnded(businessDate);
  const payAfter = typeof pay === 'number' ? pay - amountCents : undefined;
  const lost = payAfter === undefined ? 0 : Math.min(amountCents, -payAfter);
  const nearby = nearbyText(entry);
  return (
    <>
      <p>
        {takenText(entry)}
        {entry.dayIsOpen &&
          ' The day is still open, so staff can still change this entry.'}
      </p>
      <p>
        The pay for {periodText(businessDate)} goes down by {amount}
        {payAfter !== undefined &&
          `, from ${formatMoney(payAfter + amountCents)} to ${formatMoney(payAfter)}`}
        .
      </p>
      {lost > 0 && (
        <p className="drawer-salary-warning">
          This is more than the pay left for this period. If no more pay is
          added,{' '}
          {lost === amountCents ? `the ${amount}` : `${formatMoney(lost)} of it`}{' '}
          is not taken from a later period.
        </p>
      )}
      {nearby && <p className="drawer-salary-warning">{nearby}</p>}
      <p>
        If {staffMemberName} has no daily record for {formatDate(businessDate)},
        the form to add it opens next.
      </p>
      {ended && (
        <p>
          This pay period has ended. If you have not paid {staffMemberName} for
          it yet, choose Confirm. If you have, do not confirm. First add an
          Advance with a later date in Adjustments, then choose Not salary here.
        </p>
      )}
    </>
  );
}

function takenText({ businessDate, recordedByName }: Question['entry']): string {
  return `Taken on ${formatDate(businessDate)}${recordedByName ? `, recorded by ${recordedByName}` : ''}.`;
}
