import {
  useEffect,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import {
  STORAGE_QUARTERS_PER_UNIT,
  type NoRestockReason,
  type RestockStatus,
  type RestockStatusResult,
  type RestockStatusRow,
  type StockAmount,
} from '@coffee-shop/shared';
import { shopDate } from '../reporting/format';
import { StaffPageHeading } from '../staff/StaffPageHeading';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { formatDateTime, formatDay } from '../ui/format';
import { getRestockStatus } from './api';
import { amountWords, packOf, packWords, type ItemPack } from './delivery-words';
import { packAmount } from './stock-words';
import { StaffLevelValue } from './StockLevelValue';
import './restock.css';

const RANK: Record<RestockStatus, number> = {
  URGENT: 0,
  LOW: 1,
  BELOW_PAR: 2,
  ENOUGH: 3,
};

/** The most pressing first, then what the shop cannot go without. */
function mostPressingFirst(
  rows: RestockStatusRow[],
  statusOf: (row: RestockStatusRow) => RestockStatus = (row) => row.status,
) {
  return rows.sort(
    (left, right) =>
      RANK[statusOf(left)] - RANK[statusOf(right)] ||
      Number(right.critical) - Number(left.critical) ||
      left.itemName.localeCompare(right.itemName),
  );
}

/** Only for what cannot wait: every row is below its target. */
function StatusBadge({ status }: { status: RestockStatus }) {
  if (status === 'URGENT') return <Badge tone="danger">Urgent</Badge>;
  return status === 'LOW' ? <Badge tone="warning">Low</Badge> : null;
}

const itemName = (row: RestockStatusRow) =>
  row.size ? `${row.itemName} ${row.size}` : row.itemName;

const hasTarget = (row: RestockStatusRow) =>
  row.par !== null || row.parLevel !== null;

/** What is missing, and the one step that helps. */
interface MissingStep {
  title: string;
  step: string;
}

const NO_TARGET: MissingStep = {
  title: 'No target',
  step: 'Ask the owner to set one for this kind of day:',
};
const COUNTER_NOT_COUNTED: MissingStep = {
  title: 'Counter not counted',
  step: 'Count the counter for these:',
};
const STORAGE_NOT_COUNTED: MissingStep = {
  title: 'Storage not counted',
  step: 'Count storage for these:',
};
const OPEN_ONE_NOT_COUNTED: MissingStep = {
  title: 'Open one not counted',
  step: 'Count how full it is for these:',
};
const MISSING: Record<
  Exclude<NoRestockReason, 'HALF_COUNTED'> | 'COUNT_FIRST',
  MissingStep
> = {
  COUNT_FIRST: {
    title: 'Not counted today',
    step: 'Cups and lids show here after the next count:',
  },
  SIZE_MISSING: {
    title: 'Size missing',
    step: 'Ask the owner to enter these in Inventory:',
  },
  OPEN_ONE_NOT_ASKED: {
    title: 'Open one not asked yet',
    step: 'The next count will ask how full it is:',
  },
  AMOUNT_TOO_LARGE: {
    title: 'Numbers too large',
    step: 'Ask the owner to check the sizes of these:',
  },
};

function missingStep(row: RestockStatusRow): MissingStep | null {
  if (!row.reason) return hasTarget(row) ? null : NO_TARGET;
  if (row.reason !== 'HALF_COUNTED') return MISSING[row.reason];
  if (row.quantity === null && row.level === null) return COUNTER_NOT_COUNTED;
  return row.storageQuarters == null
    ? STORAGE_NOT_COUNTED
    : OPEN_ONE_NOT_COUNTED;
}

function counterWords(row: RestockStatusRow): ReactNode {
  if (row.level !== null) return <StaffLevelValue level={row.level} />;
  if (row.quantity === null) return 'not counted';
  const amount = amountWords(row.quantity, undefined);
  return row.openLevel ? (
    <>
      {amount}, open one <StaffLevelValue level={row.openLevel} />
    </>
  ) : (
    amount
  );
}

/** The owner called the pack of 12 a carton too, so `packOf` gives it no name. */
const hasItemName = (row: RestockStatusRow, pack: ItemPack) =>
  Boolean(row.packName) && pack.packName === null;

/** `2 cases`, or `2 packs of 12 cartons` when the name is not clear. */
function packsOf(quarters: number, row: RestockStatusRow): string {
  const pack = packOf(row);
  return pack && hasItemName(row, pack)
    ? `${packAmount(quarters, null)} of ${amountWords(pack.size, pack.sizeUnit)}`
    : packAmount(quarters, row.packName);
}

function storageWords(row: RestockStatusRow): string {
  if (row.storageQuarters == null) return 'not counted';
  return row.countedByPack
    ? packsOf(row.storageQuarters, row)
    : amountWords(row.storageQuarters / STORAGE_QUARTERS_PER_UNIT, undefined);
}

function targetWords(row: RestockStatusRow): ReactNode {
  if (row.par !== null) return amountWords(row.par, undefined);
  return row.parLevel === null ? (
    'not set'
  ) : (
    <StaffLevelValue level={row.parLevel} />
  );
}

function taskAmount(task: StockAmount, row: RestockStatusRow): string {
  return task.unit === 'PACK'
    ? packsOf(task.quantity * STORAGE_QUARTERS_PER_UNIT, row)
    : amountWords(task.quantity, row.unit);
}

function takesAll({ refill, countedByPack, storageQuarters }: RestockStatusRow) {
  return (
    refill != null &&
    (refill.unit === 'PACK') === (countedByPack ?? false) &&
    refill.quantity * STORAGE_QUARTERS_PER_UNIT === storageQuarters
  );
}

function refillWords(row: RestockStatusRow): string {
  const take = `Take ${taskAmount(row.refill!, row)} from storage`;
  if (!row.buy) {
    return row.reason
      ? `${take}. The app cannot tell yet if you must also buy more.`
      : take;
  }
  return [
    take,
    takesAll(row) && 'That is all of it',
    'Also on the Buy list.',
  ]
    .filter(Boolean)
    .join('. ');
}

function buyWords(row: RestockStatusRow): string {
  const { quantity, unit } = row.buy!;
  if (quantity === null) return 'Buy more. There is none left.';
  const pack = unit === 'PACK' ? packOf(row) : null;
  let size = '';
  if (pack && !pack.isOneItem && !hasItemName(row, pack)) {
    const words = amountWords(pack.size, pack.sizeUnit);
    if (quantity > 1) {
      // `2 sleeves (50 pieces)` could mean 50 in all.
      return `Buy ${packWords(quantity, pack.size, pack)}`;
    }
    size = pack.sizeUnit === row.unit ? ` (${words})` : ` of ${words}`;
  }
  return `Buy ${taskAmount({ quantity, unit }, row)}${size}`;
}

function buyReasonWords(row: RestockStatusRow): string | null {
  if (row.buyReason !== 'STORAGE_LOW') return null;
  return row.reason === 'SIZE_MISSING'
    ? "Storage is below the owner's limit. Ask the owner to enter its size in Inventory."
    : "Storage is below the owner's limit.";
}

function RestockItem({
  row,
  today,
  task,
  status = 'ENOUGH',
  why,
}: {
  row: RestockStatusRow;
  today: string;
  task?: string;
  status?: RestockStatus;
  why?: string | null;
}) {
  const facts = [
    <>Counter {counterWords(row)}</>,
    `Storage ${storageWords(row)}`,
    <>Target {targetWords(row)}</>,
    row.countedOn !== undefined &&
      row.countedOn !== today &&
      `Last counted ${formatDay(row.countedOn)}`,
  ].filter(Boolean);
  return (
    <li className="restock-item">
      <div className="restock-item-head">
        <h3>{itemName(row)}</h3>
        <StatusBadge status={status} />
        {task && <p className="restock-item-task">{task}</p>}
      </div>
      <p className="restock-item-facts">
        <span className="restock-facts">
          {why && <span className="restock-fact">{why} </span>}
          {facts.map((fact, index) => (
            <span className="restock-fact" key={index}>
              {index > 0 && <span className="restock-dot"> · </span>}
              {fact}
            </span>
          ))}
        </span>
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
  empty?: string;
  rows: RestockStatusRow[];
  children: ReactNode;
}) {
  return (
    <section className="restock-section" aria-labelledby={id}>
      <h2 id={id} tabIndex={-1}>
        {title} <span className="restock-section-number">{rows.length}</span>
      </h2>
      <p className="restock-section-about">{description}</p>
      {rows.length === 0 ? <p className="restock-empty">{empty}</p> : children}
    </section>
  );
}

function UnknownItems({ rows }: { rows: RestockStatusRow[] }) {
  const groups = new Map<MissingStep, RestockStatusRow[]>();
  for (const row of rows) {
    const missing = missingStep(row)!;
    groups.set(missing, [...(groups.get(missing) ?? []), row]);
  }
  return (
    <ul className="restock-list">
      {[...groups].map(([{ title, step }, items]) => (
        <li key={title} className="restock-reason">
          <strong>
            {title} ({items.length}).
          </strong>{' '}
          {step}{' '}
          {items.map((row, index) => (
            <span key={row.inventoryItemId}>
              {itemName(row)}
              {RANK[row.status] < RANK.BELOW_PAR && ' '}
              <StatusBadge status={row.status} />
              {index < items.length - 1 && ', '}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}

/** The POS header stays on screen, so a plain link would put the list under it. */
function goToList(event: MouseEvent<HTMLAnchorElement>) {
  const heading = document.getElementById(event.currentTarget.hash.slice(1));
  if (!heading) return;
  event.preventDefault();
  const header = document.querySelector('.staff-workspace-header');
  heading.focus({ preventScroll: true });
  window.scrollBy({
    top:
      heading.getBoundingClientRect().top -
      (header?.getBoundingClientRect().height ?? 0) -
      16,
  });
}

function RestockLists({ result }: { result: RestockStatusResult }) {
  const today = result.businessDay.businessDate ?? shopDate();
  const { rows } = result;
  const refill = mostPressingFirst(
    rows.filter((row) => row.refill),
    (row) => row.refill!.status,
  );
  const buy = mostPressingFirst(
    rows.filter((row) => row.buy),
    (row) => row.buy!.status,
  );
  const notToBuy = mostPressingFirst(rows.filter((row) => !row.buy));
  // An item to refill can be here too: storage may not be enough.
  const unknown = notToBuy.filter((row) => missingStep(row));
  const enough = notToBuy.filter((row) => !row.refill && !missingStep(row));
  const canCheckAll = !rows.some((row) => missingStep(row));
  const nothing = (what: string) =>
    canCheckAll
      ? `Nothing to ${what}.`
      : `Nothing to ${what} among the items we can check.`;
  const link = (id: string, words: string, items: RestockStatusRow[]) => (
    <a href={`#${id}`} onClick={goToList}>
      {words} {items.length}
    </a>
  );

  return (
    <>
      <p className="restock-source">
        From the {result.selectedPhase === 'close' ? 'closing' : 'opening'}{' '}
        count of {formatDateTime(result.selectedCountRecordedAt!)}. Sales,
        deliveries and refills after this count are not included.
      </p>
      <nav className="restock-links" aria-label="Restock lists">
        {link('restock-refill', 'Refill', refill)}
        {link('restock-buy', 'Buy', buy)}
        {unknown.length > 0 && link('restock-unknown', 'Cannot tell', unknown)}
      </nav>
      <RestockSection
        id="restock-refill"
        title="Refill the counter"
        description="Storage has these. Bring them to the counter."
        empty={nothing('refill')}
        rows={refill}
      >
        <ul className="restock-list">
          {refill.map((row) => (
            <RestockItem
              key={row.inventoryItemId}
              row={row}
              today={today}
              status={row.refill!.status}
              task={refillWords(row)}
            />
          ))}
        </ul>
      </RestockSection>
      <RestockSection
        id="restock-buy"
        title="Buy"
        description="The shop does not have enough of these."
        empty={nothing('buy')}
        rows={buy}
      >
        <ul className="restock-list">
          {buy.map((row) => (
            <RestockItem
              key={row.inventoryItemId}
              row={row}
              today={today}
              status={row.buy!.status}
              task={buyWords(row)}
              why={buyReasonWords(row)}
            />
          ))}
        </ul>
      </RestockSection>
      {unknown.length > 0 && (
        <RestockSection
          id="restock-unknown"
          title="Cannot tell yet"
          description="These need one more step before the app can say what to buy."
          rows={unknown}
        >
          <UnknownItems rows={unknown} />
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
