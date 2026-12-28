import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ReopenRefusal,
  type DayClosingHistory,
} from '@coffee-shop/shared';
import { bringIntoView, useSaveId } from '../saving/save-id';
import {
  gotNoAnswer,
  reopenBusinessDay,
  TradingDayApiError,
} from '../trading-day/api';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { formatDayAndMonth, formatFullDate } from '../ui/format';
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

export function ReopenDayDialog({
  history,
  onClose,
  onOutOfDate,
  onReopened,
}: {
  history: DayClosingHistory;
  onClose: () => void;
  /** The day is not as the window behind shows it, or nobody knows. */
  onOutOfDate: (message: string) => void;
  onReopened: () => void;
}) {
  const { businessDate, tradingDayId, savedFromThisDay } = history;
  const saveId = useSaveId();
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [otherDayIsOpen, setOtherDayIsOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isUnsure, setIsUnsure] = useState(false);
  const reasonRef = useRef<HTMLInputElement>(null);
  useLeaveWarning(
    isUnsure,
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
    setOtherDayIsOpen(false);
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
        setError(
          'We could not confirm that this day was reopened. Tap Reopen day again: it will not be reopened twice.',
        );
        return;
      }
      setIsUnsure(false);
      const { code, message, status } = failure as TradingDayApiError;
      if (
        code === ReopenRefusal.DAY_ALREADY_OPEN ||
        code === ReopenRefusal.NO_CLOSING_RECORD
      ) {
        onOutOfDate(message);
      } else if (status === 400) {
        setReasonError(message);
      } else {
        setOtherDayIsOpen(code === ReopenRefusal.OTHER_DAY_OPEN);
        setError(
          status === 403 ? 'Only an admin can reopen a day.' : message,
        );
      }
    } finally {
      setIsSaving(false);
    }
  }

  const close = () => {
    if (isUnsure) {
      onOutOfDate('This day may be open again. Check it here before you go on.');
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
      {businessDate !== shopDate() && (
        <p className="day-record-warning">
          While this day is open, today cannot be open. Anything sold now goes
          into {formatDayAndMonth(businessDate)}. Reopen before the shop opens
          or after it closes.
        </p>
      )}
      <p className="day-record-text">{savedText(savedFromThisDay)}</p>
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
      {error && (
        <div className="day-record-error" role="alert" ref={bringIntoView}>
          <p>{error}</p>
          {otherDayIsOpen && (
            <p>Staff close a day on the till: Menu, then Close Day.</p>
          )}
        </div>
      )}
    </Dialog>
  );
}
