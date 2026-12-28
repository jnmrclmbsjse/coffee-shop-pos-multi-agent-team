import { Fragment, useCallback, useEffect, useState } from 'react';
import {
  TradingDayStatus,
  type DailyReconciliation,
  type DayClosingHistory,
  type NumberedDayClosing,
  type TimesReopened,
} from '@coffee-shop/shared';
import { getClosingHistory } from '../trading-day/api';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { formatDate, formatFullDate, formatMoment, formatMoney } from '../ui/format';
import { formatCount, formatSignedCount } from './format';
import { ReopenDayDialog } from './ReopenDayDialog';
import './day-record.css';

export function timesReopenedText(times: number): string {
  return times === 1 ? 'Reopened once' : `Reopened ${times} times`;
}

/** For the row of one day: how often it was reopened, and its closings. */
export function DayRecord({
  day,
  onChanged,
}: {
  day: Pick<DailyReconciliation, 'tradingDayId' | 'date' | 'status'> &
    // Missing from an API that is older than this page.
    Partial<TimesReopened>;
  onChanged: () => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const timesReopened = day.timesReopened ?? 0;
  if (day.status === 'open' && timesReopened === 0) return null;
  return (
    <div className="day-record">
      {timesReopened > 0 && (
        <Badge tone="warning">{timesReopenedText(timesReopened)}</Badge>
      )}
      <Button
        aria-label={`Closing record of ${formatDate(day.date)}`}
        onClick={() => setIsOpen(true)}
      >
        Closing record
      </Button>
      {isOpen && (
        <DayRecordDialog
          tradingDayId={day.tradingDayId}
          businessDate={day.date}
          onClose={(hasChanged) => {
            setIsOpen(false);
            if (hasChanged) onChanged();
          }}
        />
      )}
    </div>
  );
}

function DayRecordDialog({
  tradingDayId,
  businessDate,
  onClose,
}: {
  tradingDayId: string;
  businessDate: string;
  onClose: (hasChanged: boolean) => void;
}) {
  const [history, setHistory] = useState<DayClosingHistory | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [isReopening, setIsReopening] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [hasChanged, setHasChanged] = useState(false);

  const load = useCallback(() => {
    let isCurrent = true;
    setHistory(null);
    setLoadFailed(false);
    getClosingHistory(tradingDayId)
      .then((loaded) => {
        if (isCurrent) setHistory(loaded);
      })
      .catch(() => {
        if (isCurrent) setLoadFailed(true);
      });
    return () => {
      isCurrent = false;
    };
  }, [tradingDayId]);
  useEffect(() => load(), [load]);

  const showChange = (text: string) => {
    setIsReopening(false);
    setHasChanged(true);
    setMessage(text);
    load();
  };

  const canReopen =
    history?.status === TradingDayStatus.CLOSED && history.closings.length > 0;

  return (
    <Dialog
      title={formatFullDate(businessDate)}
      description={history ? statusText(history) : 'Closing record'}
      wide
      onClose={() => onClose(hasChanged)}
      startAction={
        canReopen && (
          <Button onClick={() => setIsReopening(true)}>Reopen this day</Button>
        )
      }
      actions={<Button onClick={() => onClose(hasChanged)}>Done</Button>}
    >
      <div aria-live="polite">
        {message && <p className="day-record-warning">{message}</p>}
        {!history && !loadFailed && (
          <p className="day-record-text">Loading the closing record…</p>
        )}
      </div>
      {loadFailed && (
        <div className="day-record-error" role="alert">
          <p>The closing record could not be loaded.</p>
          <Button onClick={load}>Try again</Button>
        </div>
      )}
      {history && history.closings.length === 0 && (
        <p className="day-record-text">This day has no closing record.</p>
      )}
      {history && history.closings.length > 0 && (
        <>
          <ClosingHistory history={history} />
          <ClosingFigures closings={history.closings} />
        </>
      )}
      {isReopening && history && (
        <ReopenDayDialog
          history={history}
          onClose={() => setIsReopening(false)}
          onOutOfDate={showChange}
          onReopened={() =>
            showChange(
              `${formatFullDate(businessDate)} is open again. Staff close it again on the till when the changes are done.`,
            )
          }
        />
      )}
    </Dialog>
  );
}

function statusText({ closings, status }: DayClosingHistory): string {
  const times =
    closings.length === 1 ? 'Closed once' : `Closed ${closings.length} times`;
  return status === TradingDayStatus.OPEN ? `${times}. Open now.` : times;
}

function ClosingHistory({ history }: { history: DayClosingHistory }) {
  return (
    <ol className="day-record-history">
      {history.closings.map((closing) => (
        <Fragment key={closing.id}>
          <li>
            Closed by {closing.closedByNameSnapshot} on{' '}
            {formatMoment(closing.closedAt)}
          </li>
          {closing.reopening && (
            <li className="is-reopening">
              Reopened by {closing.reopening.reopenedByName} on{' '}
              {formatMoment(closing.reopening.reopenedAt)}:{' '}
              {closing.reopening.reason}
            </li>
          )}
        </Fragment>
      ))}
      {history.status === TradingDayStatus.OPEN && (
        <li>Open now. The new figures show here after it is closed again.</li>
      )}
    </ol>
  );
}

type Figure = [name: string, value: (closing: NumberedDayClosing) => string];

const MONEY_FIGURES: Figure[] = (
  [
    ['Opening float', 'openingFloatCents'],
    ['Cash sales', 'cashSalesCents'],
    ['Online sales', 'onlineSalesCents'],
    ['Cash tips', 'cashTipsCents'],
    ['Cash in', 'cashInCents'],
    ['Cash out', 'cashOutCents'],
    ['Expenses', 'cashExpensesCents'],
    ['Change still owed', 'outstandingChangeCents'],
    ['Expected cash', 'expectedCashCents'],
    ['Counted cash', 'actualCashCents'],
    ['Difference', 'varianceCents'],
  ] as const
).map(([name, key]) => [name, (closing) => formatMoney(closing[key])]);

/** Cups and lids of all closings: one can be in the second closing only. */
function packagingFigures(closings: NumberedDayClosing[]): Figure[] {
  const names = new Map(
    closings
      .flatMap(({ lines }) => lines)
      .map((line) => [
        line.inventoryItemId,
        line.size
          ? `${line.itemNameSnapshot} · ${line.size}`
          : line.itemNameSnapshot,
      ]),
  );
  return [...names].map(([itemId, name]) => [
    name,
    ({ lines }) => {
      const line = lines.find(({ inventoryItemId }) => inventoryItemId === itemId);
      if (!line) return 'Not in this closing';
      const { expectedQty, actualQty, varianceQty } = line;
      return [
        expectedQty === null
          ? 'No expected count'
          : `Expected ${formatCount(expectedQty)}`,
        actualQty === null ? 'not counted' : `counted ${formatCount(actualQty)}`,
        varianceQty !== null &&
          `difference ${formatSignedCount(varianceQty)}`,
      ]
        .filter(Boolean)
        .join(', ');
    },
  ]);
}

function ClosingFigures({ closings }: { closings: NumberedDayClosing[] }) {
  const figures: Figure[] = [
    ...MONEY_FIGURES,
    ['Reason', (closing) => closing.varianceReason ?? 'None'],
    ...packagingFigures(closings),
  ];
  return (
    <div
      className="day-record-figures"
      role="region"
      aria-label="Figures of each closing"
      tabIndex={0}
    >
      <table>
        <thead>
          <tr>
            <td />
            {closings.map(({ closingNumber }) => (
              <th scope="col" key={closingNumber}>
                Closing {closingNumber}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {figures.map(([name, value], row) => (
            <tr key={row}>
              <th scope="row">{name}</th>
              {closings.map((closing, index) => {
                const text = value(closing);
                const before = closings[index - 1];
                const isChanged = before && value(before) !== text;
                return (
                  <td
                    className={isChanged ? 'is-changed' : undefined}
                    key={closing.id}
                  >
                    {text}
                    {isChanged && <small>Changed</small>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
