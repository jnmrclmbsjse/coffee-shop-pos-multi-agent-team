import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ReopenRefusal,
  type DayClosingHistory,
} from '@coffee-shop/shared';
import { useSaveId } from '../saving/save-id';
import {
  gotNoAnswer,
  reopenBusinessDay,
  TradingDayApiError,
} from '../trading-day/api';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { formatDate, formatDayAndMonth, formatFullDate } from '../ui/format';
import { Notice } from '../ui/Notice';
import { useLeaveWarning } from '../ui/use-leave-warning';
import { shopDate } from './format';

function counted(count: number, name: string, names: string): string {
  return `${count} ${count === 1 ? name : names}`;
}

function savedText({
  journalDeposits,
  payEntries,
}: DayClosingHistory['savedFromThisDay']): string {
  const parts = [
    journalDeposits > 0 &&
      counted(journalDeposits, 'journal deposit', 'journal deposits'),
    payEntries > 0 && counted(payEntries, 'pay entry', 'pay entries'),
  ].filter(Boolean);
  if (parts.length === 0) {
    return 'Saved deposits, pay entries and payslips do not change by themselves.';
  }
  return `Already saved from this day: ${parts.join(' and ')}. ${
    journalDeposits + payEntries === 1
      ? 'It does not change by itself. Check it'
      : 'They do not change by themselves. Check them'
  } after you close the day again. Payslips you already gave out do not change either.`;
}

/** Once today is closed, the till cannot open it again. */
function closeFirstText(openBusinessDate: string | null): string {
  const how = 'Staff close a day on the till: Menu, then Close Day.';
  return openBusinessDate === shopDate()
    ? `${how} Afterwards, reopen ${formatDate(openBusinessDate)} here too if the shop still sells today. Staff cannot open it again.`
    : how;
}

export function ReopenDayDialog({
  history,
  onClose,
  onOutOfDate,
  onReopened,
}: {
  history: DayClosingHistory;
  onClose: () => void;
  /** The day is not as the window behind shows it, or nobody knows. */
  onOutOfDate: (title: string, text?: string) => void;
  onReopened: () => void;
}) {
  const { businessDate, tradingDayId, savedFromThisDay } = history;
  const saveId = useSaveId();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<{ title: string; text?: string } | null>(
    null,
  );
  const [isSaving, setIsSaving] = useState(false);
  const [isUnsure, setIsUnsure] = useState(false);
  const reasonRef = useRef<HTMLInputElement>(null);
  useLeaveWarning(
    isSaving || isUnsure,
    'This day may be open again. If you leave, check it in Reports. Leave this page?',
  );

  // The field takes focus only after the save has ended.
  useEffect(() => {
    if (reasonError && !isSaving) reasonRef.current?.focus();
  }, [reasonError, isSaving]);

  async function reopen(event: FormEvent) {
    event.preventDefault();
    setReasonError(null);
    setError(null);
    if (!reason.trim()) {
      setReasonError('Write why you are reopening this day.');
      return;
    }
    setIsSaving(true);
    try {
      await reopenBusinessDay(tradingDayId, {
        clientGeneratedId: saveId.current(),
        reason: reason.trim(),
      });
      onReopened();
    } catch (failure) {
      if (gotNoAnswer(failure)) {
        setIsUnsure(true);
        setError({
          title: 'We could not confirm that this day was reopened.',
          text: 'Tap Reopen day again: it will not be reopened twice.',
        });
        return;
      }
      setIsUnsure(false);
      const { code, message, openBusinessDate, status } =
        failure as TradingDayApiError;
      if (
        code === ReopenRefusal.DAY_ALREADY_OPEN ||
        code === ReopenRefusal.NO_CLOSING_RECORD
      ) {
        onOutOfDate(message);
      } else if (status === 400) {
        setReasonError(message);
      } else {
        setError({
          title: status === 403 ? 'Only an admin can reopen a day.' : message,
          text:
            code === ReopenRefusal.OTHER_DAY_OPEN
              ? closeFirstText(openBusinessDate)
              : undefined,
        });
      }
    } finally {
      setIsSaving(false);
    }
  }

  const close = () => {
    if (isUnsure) {
      onOutOfDate(
        'This day may be open again.',
        'Check it here before you go on.',
      );
    } else {
      onClose();
    }
  };

  return (
    <Dialog
      title={`Reopen ${formatFullDate(businessDate)}?`}
      description="Staff can add and change orders, payments, cash and counts on this day again until it is closed. The closing you have now is kept. Your name, the reason and the time are saved and cannot be removed."
      busy={isSaving}
      onClose={close}
      onSubmit={(event) => void reopen(event)}
      actions={
        <>
          <Button busy={isSaving} onClick={close}>
            Keep closed
          </Button>
          <Button kind="primary" type="submit" busy={isSaving}>
            {isSaving ? 'Reopening…' : 'Reopen day'}
          </Button>
        </>
      }
    >
      {error && (
        <Notice tone="danger" title={error.title} takeFocus>
          {error.text && <p>{error.text}</p>}
        </Notice>
      )}
      {businessDate !== shopDate() && (
        <Notice
          tone="warning"
          title="While this day is open, today cannot be open."
        >
          <p>
            Anything sold now goes into {formatDayAndMonth(businessDate)}.
            Reopen before the shop opens or after it closes.
          </p>
        </Notice>
      )}
      <p>{savedText(savedFromThisDay)}</p>
      <Field
        label="Why are you reopening this day?"
        help="Staff can read this reason while the day is open."
        required
        error={reasonError}
      >
        {(control) => (
          <input
            {...control}
            ref={reasonRef}
            type="text"
            maxLength={255}
            autoComplete="off"
            value={reason}
            // A retry returns the first reopening, with the reason sent then.
            readOnly={isSaving || isUnsure}
            onChange={(event) => {
              setReason(event.target.value);
              setReasonError(null);
            }}
          />
        )}
      </Field>
    </Dialog>
  );
}
