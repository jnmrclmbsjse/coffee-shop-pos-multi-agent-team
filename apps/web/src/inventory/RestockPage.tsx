import { useEffect, useState, type ReactNode } from 'react';
import {
  CountMethod,
  STORAGE_QUARTERS_PER_UNIT,
  type NoRestockReason,
  type RestockStatus,
  type RestockStatusResult,
  type RestockStatusRow,
  type RestockTask,
} from '@coffee-shop/shared';
import { formatStockLevel, shopDate } from '../reporting/format';
import { StaffPageHeading } from '../staff/StaffPageHeading';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { formatDateTime, formatDay } from '../ui/format';
import { getRestockStatus } from './api';
import { amountWords } from './delivery-words';
import { packAmount, packSizeWords } from './stock-words';
import './restock.css';

const STATUS: Record<
  Exclude<RestockStatus, 'ENOUGH'>,
  { rank: number; tone: BadgeTone; words: string }
> = {
  URGENT: { rank: 0, tone: 'danger', words: 'Urgent' },
  LOW: { rank: 1, tone: 'warning', words: 'Low' },
  BELOW_PAR: { rank: 2, tone: 'neutral', words: 'Below target' },
};

const statusOf = (status: RestockStatus) =>
  STATUS[status === 'ENOUGH' ? 'BELOW_PAR' : status];

type Shortage = 'refill' | 'buy';

/** The most pressing first, then what the shop cannot go without. */
function shortRows(rows: RestockStatusRow[], task: Shortage) {
  return rows
    .filter((row) => row[task])
    .sort(
      (left, right) =>
        statusOf(left[task]!.status).rank -
          statusOf(right[task]!.status).rank ||
        Number(right.critical) - Number(left.critical) ||
        left.itemName.localeCompare(right.itemName),
    );
}

const isLevelItem = (row: RestockStatusRow) =>
  row.countMethod === CountMethod.LEVEL;

function reasonWords(
  reason: NoRestockReason,
  row: RestockStatusRow,
): string {
  switch (reason) {
    case 'SIZE_MISSING':
      return 'The owner must enter its size first.';
    case 'OPEN_ONE_NOT_ASKED':
      return 'The next count will ask how full the open one is.';
    case 'AMOUNT_TOO_LARGE':
      return 'The numbers are too large. Ask the owner to check its size.';
    case 'HALF_COUNTED':
      if (row.quantity === null && row.level === null) {
        return 'The counter was not counted.';
      }
      return row.storageQuarters == null
        ? 'Storage was not counted.'
        : 'How full the open one is was not counted.';
  }
}

const hasTarget = (row: RestockStatusRow) =>
  row.par !== null || row.parLevel !== null;

function whyUnknown(row: RestockStatusRow): string | null {
  if (row.reason) return reasonWords(row.reason, row);
  return hasTarget(row) ? null : 'No target is set for this kind of day.';
}

function counterWords(row: RestockStatusRow): string {
  if (isLevelItem(row)) {
    return row.level === null ? 'Not counted' : formatStockLevel(row.level);
  }
  if (row.quantity === null) return 'Not counted';
  const amount = amountWords(row.quantity, row.unit);
  return row.openLevel
    ? `${amount}, open one: ${formatStockLevel(row.openLevel)}`
    : amount;
}

function storageWords(row: RestockStatusRow): string {
  if (row.storageQuarters == null) return 'Not counted';
  return row.countedByPack
    ? packAmount(row.storageQuarters, row.packName)
    : amountWords(row.storageQuarters / STORAGE_QUARTERS_PER_UNIT, row.unit);
}

function targetWords(row: RestockStatusRow): string {
  if (!hasTarget(row)) return 'Not set';
  return row.par === null
    ? formatStockLevel(row.parLevel)
    : amountWords(row.par, row.unit);
}

function taskAmount(task: RestockTask, row: RestockStatusRow): string {
  return task.unit === 'PACK'
    ? packAmount(task.quantity * STORAGE_QUARTERS_PER_UNIT, row.packName)
    : amountWords(task.quantity, row.unit);
}

function refillWords(row: RestockStatusRow): string {
  return `Take ${taskAmount(row.refill!, row)} from storage`;
}

function buyWords(row: RestockStatusRow): string {
  const size =
    row.buy!.unit === 'PACK' && row.baseUnit && row.packSize
      ? ` of ${packSizeWords(row.baseUnit, row.packSize)}`
      : '';
  return `Buy ${taskAmount(row.buy!, row)}${size}`;
}

function RestockItem({
  row,
  today,
  task,
  status,
  why,
}: {
  row: RestockStatusRow;
  today: string;
  task?: string;
  status?: RestockStatus;
  why?: string | null;
}) {
  return (
    <li className="restock-item">
      <div className="restock-item-head">
        <h3>{row.itemName}</h3>
        {status && (
          <Badge tone={statusOf(status).tone}>{statusOf(status).words}</Badge>
        )}
      </div>
      {task && <p className="restock-item-task">{task}</p>}
      {why && (
        <p className={task ? 'restock-item-why' : 'restock-item-task'}>{why}</p>
      )}
      <dl className="restock-item-facts">
        <div>
          <dt>At the counter</dt>
          <dd>{counterWords(row)}</dd>
        </div>
        <div>
          <dt>In storage</dt>
          <dd>{storageWords(row)}</dd>
        </div>
        <div>
          <dt>Target</dt>
          <dd>{targetWords(row)}</dd>
        </div>
      </dl>
      <p className="restock-item-counted">
        {row.countedOn === undefined || row.countedOn === today
          ? 'Counted today'
          : `Last counted ${formatDay(row.countedOn)}`}
      </p>
    </li>
  );
}

function RestockSection({
  id,
  title,
  description,
  empty,
  rows,
  children,
}: {
  id: string;
  title: string;
  description: string;
  empty: string;
  rows: RestockStatusRow[];
  children: (row: RestockStatusRow) => ReactNode;
}) {
  return (
    <section className="restock-section" aria-labelledby={id}>
      <h2 id={id}>
        {title}
        {rows.length > 0 && (
          <>
            {' '}
            <span className="restock-section-number">{rows.length}</span>
          </>
        )}
      </h2>
      <p className="restock-section-about">{description}</p>
      {rows.length === 0 ? (
        <p className="restock-empty">{empty}</p>
      ) : (
        <ul className="restock-list">{rows.map(children)}</ul>
      )}
    </section>
  );
}

function RestockLists({ result }: { result: RestockStatusResult }) {
  const today = result.businessDay.businessDate ?? shopDate();
  const { rows } = result;
  const refill = shortRows(rows, 'refill');
  const buy = shortRows(rows, 'buy');
  const others = rows
    .filter((row) => !row.refill && !row.buy)
    .sort((left, right) => left.itemName.localeCompare(right.itemName));
  const unknown = others.filter((row) => whyUnknown(row));
  const enough = others.filter((row) => !whyUnknown(row));

  return (
    <>
      <p className="restock-source">
        From the {result.selectedPhase === 'close' ? 'closing' : 'opening'}{' '}
        count of {formatDateTime(result.selectedCountRecordedAt!)}. Sales and
        deliveries after a count are not in these numbers.
      </p>
      <RestockSection
        id="restock-refill"
        title="Refill the counter"
        description="Storage has these. Bring them to the counter."
        empty="Nothing to refill."
        rows={refill}
      >
        {(row) => (
          <RestockItem
            key={row.inventoryItemId}
            row={row}
            today={today}
            status={row.refill!.status}
            task={refillWords(row)}
          />
        )}
      </RestockSection>
      <RestockSection
        id="restock-buy"
        title="Buy"
        description="The counter and storage together are not enough."
        empty="Nothing to buy."
        rows={buy}
      >
        {(row) => (
          <RestockItem
            key={row.inventoryItemId}
            row={row}
            today={today}
            status={row.buy!.status}
            task={buyWords(row)}
            why={row.reason && reasonWords(row.reason, row)}
          />
        )}
      </RestockSection>
      {unknown.length > 0 && (
        <RestockSection
          id="restock-unknown"
          title="Cannot tell yet"
          description="Something is missing, so the app does not guess."
          empty=""
          rows={unknown}
        >
          {(row) => (
            <RestockItem
              key={row.inventoryItemId}
              row={row}
              today={today}
              why={whyUnknown(row)}
            />
          )}
        </RestockSection>
      )}
      {enough.length > 0 && (
        <details className="restock-enough">
          <summary>
            {enough.length === 1
              ? '1 item has enough'
              : `${enough.length} items have enough`}
          </summary>
          <ul className="restock-list">
            {enough.map((row) => (
              <RestockItem key={row.inventoryItemId} row={row} today={today} />
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** A server from before the two lists would make every item look enough. */
const hasLists = ({ rows }: RestockStatusResult) =>
  rows.every((row) => row.refill !== undefined && row.buy !== undefined);

export function RestockStatusPage() {
  const [result, setResult] = useState<RestockStatusResult | null>(null);
  const [state, setState] = useState<'loading' | 'failed' | 'ready'>('loading');
  const [loadVersion, setLoadVersion] = useState(0);

  useEffect(() => {
    document.title = 'Restock · UCM Coffee Studio';
  }, []);

  useEffect(() => {
    let cancelled = false;
    setState('loading');
    getRestockStatus()
      .then((next) => {
        if (cancelled) return;
        setResult(next);
        setState(hasLists(next) ? 'ready' : 'failed');
      })
      .catch(() => {
        if (!cancelled) setState('failed');
      });
    return () => {
      cancelled = true;
    };
  }, [loadVersion]);

  return (
    <main id="staff-main" className="staff-inventory-workspace">
      <section
        className="staff-inventory-screen restock-page"
        aria-labelledby="restock-title"
      >
        <StaffPageHeading
          headingId="restock-title"
          title="Restock"
          description="What to bring to the counter, and what to buy."
        />
        {state === 'loading' && <p role="status">Loading stock…</p>}
        {state === 'failed' && (
          <div className="staff-inventory-blocking" role="alert">
            <p>Restock status could not be loaded. Try again.</p>
            <Button onClick={() => setLoadVersion((version) => version + 1)}>
              Try again
            </Button>
          </div>
        )}
        {state === 'ready' &&
          result &&
          (result.hasCount ? (
            <RestockLists result={result} />
          ) : (
            <div className="staff-inventory-blocking" role="status">
              <p>No stock count has been saved yet.</p>
            </div>
          ))}
      </section>
    </main>
  );
}
