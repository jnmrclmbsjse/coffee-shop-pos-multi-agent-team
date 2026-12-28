import {
  Fragment,
  useCallback,
  useEffect,
  useState,
  type ComponentProps,
} from 'react';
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
import { DataTable } from '../ui/DataTable';
import { Dialog } from '../ui/Dialog';
import { formatDate, formatFullDate, formatMoment, formatMoney } from '../ui/format';
import { Loading, Notice } from '../ui/Notice';
import { Panel } from '../ui/Panel';
import { formatCount, formatSignedCount } from './format';
import { ReopenDayDialog } from './ReopenDayDialog';
import { ReportFailure } from './ReportRange';
import './day-record.css';

export function timesReopenedText(times: number): string {
  return times === 1 ? 'Reopened once' : `Reopened ${times} times`;
}

/** Beside the status. `times` is missing from an API older than this page. */
export function ReopenedBadge({ times = 0 }: { times?: number }) {
  return times > 0 && <Badge tone="warning">{timesReopenedText(times)}</Badge>;
}

/** In the Details of one day: its closings, and reopening it. */
export function DayRecord({
  day,
  onChanged,
}: {
  day: Pick<DailyReconciliation, 'tradingDayId' | 'date' | 'status'> &
    Partial<TimesReopened>;
  onChanged: () => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  if (day.status === 'open' && !day.timesReopened) return null;
  return (
    <div>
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
  const [message, setMessage] = useState<ComponentProps<typeof Notice> | null>(
    null,
  );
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

  const showChange = (change: ComponentProps<typeof Notice>) => {
    setIsReopening(false);
    setHasChanged(true);
    setMessage(change);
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
      {message && <Notice {...message} takeFocus />}
      {!history && !loadFailed && (
        <Loading label="Loading the closing record…" />
      )}
      {loadFailed && (
        <ReportFailure
          message="The closing record could not be loaded."
          onRetry={load}
        />
      )}
      {history && history.closings.length === 0 && (
        <p>This day has no closing record.</p>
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
          onOutOfDate={(title, text) =>
            showChange({
              tone: 'warning',
              title,
              children: text && <p>{text}</p>,
            })
          }
          onReopened={() =>
            showChange({
              tone: 'success',
              title: `${formatFullDate(businessDate)} is open again.`,
              children: (
                <p>
                  Staff close it again on the till when the changes are done.
                </p>
              ),
            })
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
    <Panel title="Figures of each closing">
      <DataTable
        label="Figures of each closing"
        stacked
        minWidth={`${(closings.length + 1) * 160}px`}
        rows={figures}
        rowKey={([name]) => name}
        columns={[
          {
            key: 'figure',
            heading: 'Figure',
            label: '',
            rowHeader: true,
            cell: ([name]) => name,
          },
          ...closings.map((closing, index) => ({
            key: closing.id,
            heading: `Closing ${closing.closingNumber}`,
            cell: ([, value]: Figure) => {
              const text = value(closing);
              const before = closings[index - 1];
              return (
                <span className="day-record-figure">
                  {text}
                  {before && value(before) !== text && (
                    <Badge tone="warning">Changed</Badge>
                  )}
                </span>
              );
            },
          })),
        ]}
      />
    </Panel>
  );
}
