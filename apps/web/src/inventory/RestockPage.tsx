import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';
import {
  STORAGE_QUARTERS_PER_UNIT,
  type NoRestockReason,
  type RestockStatus,
  type RestockStatusResult,
  type RestockStatusRow,
  type StockAmount,
  type StockEstimate,
} from '@coffee-shop/shared';
import { useCheckOnReturn } from '../dashboard/use-check-on-return';
import { shopDate } from '../reporting/format';
import { StaffPageHeading } from '../staff/StaffPageHeading';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/DataTable';
import { formatDateTime, formatDay, formatDayAndMonth } from '../ui/format';
import { Loading, Notice } from '../ui/Notice';
import { Panel } from '../ui/Panel';
import { scrollUnderHeader } from '../ui/under-header';
import { getBuyList, getRestockStatus } from './api';
import { amountWords, packOf, packWords, type ItemPack } from './delivery-words';
import { firstName } from './closing-suggestions';
import { leftWords } from './ingredient-words';
import {
  buyOf,
  hasLists,
  isUnknown,
  itemName,
  OLD_COUNT_WORDS,
  oldCount,
  restockLists,
} from './restock-lists';
import { packAmount } from './stock-words';
import { StaffLevelValue, StockLevelValue } from './StockLevelValue';
import './restock.css';

/** Only for what cannot wait: every row is below its target. */
function StatusBadge({ status }: { status: RestockStatus }) {
  if (status === 'URGENT') return <Badge tone="danger">Urgent</Badge>;
  return status === 'LOW' ? <Badge tone="warning">Low</Badge> : null;
}

/** What is missing, and the one step that helps. */
interface MissingStep {
  title: string;
  step: string;
  /** The same step for the owner, who does it on the page of the item. */
  ownerStep?: string;
}

const NO_TARGET: MissingStep = {
  title: 'No target',
  step: 'Ask the owner to set one for this kind of day:',
  ownerStep: 'Set one for this kind of day:',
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
  Exclude<NoRestockReason, 'HALF_COUNTED'> | 'COUNT_FIRST' | 'NOT_COUNTED_YET',
  MissingStep
> = {
  COUNT_FIRST: {
    title: 'Not counted today',
    step: 'Cups and lids show here after the next count:',
  },
  NOT_COUNTED_YET: {
    title: 'Not counted yet',
    step: 'Include these in the next count:',
  },
  SIZE_MISSING: {
    title: 'Size missing',
    step: 'Ask the owner to enter these in Inventory:',
    ownerStep: 'Enter the sizes of these:',
  },
  OPEN_ONE_NOT_ASKED: {
    title: 'Open one not asked yet',
    step: 'The next count will ask how full it is:',
  },
  AMOUNT_TOO_LARGE: {
    title: 'Numbers too large',
    step: 'Ask the owner to check the sizes of these:',
    ownerStep: 'Check the sizes of these:',
  },
};

/** Only for an item that `isUnknown`. */
function missingStep(row: RestockStatusRow): MissingStep {
  if (!row.reason) return NO_TARGET;
  if (row.reason !== 'HALF_COUNTED') return MISSING[row.reason];
  if (row.quantity === null && row.level === null) return COUNTER_NOT_COUNTED;
  return row.storageQuarters == null
    ? STORAGE_NOT_COUNTED
    : OPEN_ONE_NOT_COUNTED;
}

/** Drawn for the owner. Staff choose words or pictures on the count. */
type LevelValue = typeof StaffLevelValue | typeof StockLevelValue;

function counterWords(row: RestockStatusRow, Level: LevelValue): ReactNode {
  if (row.level !== null) return <Level level={row.level} />;
  if (row.quantity === null) return 'not counted';
  const amount = amountWords(row.quantity, undefined);
  return row.openLevel ? (
    <>
      {amount}, open one <Level level={row.openLevel} />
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

function targetWords(row: RestockStatusRow, Level: LevelValue): ReactNode {
  if (row.par !== null) return amountWords(row.par, undefined);
  return row.parLevel === null ? (
    'not set'
  ) : (
    <Level level={row.parLevel} />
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

/** The place that staff did count comes first (ADR 0041). */
function countedHalf(row: RestockStatusRow, Level: LevelValue): ReactNode[] {
  const hasCounter = row.quantity !== null || row.level !== null;
  return [
    hasCounter && <>Counter: {counterWords(row, Level)} (counted)</>,
    row.storageQuarters != null && `Storage: ${storageWords(row)} (counted)`,
  ];
}

function notCountedPlace(row: RestockStatusRow): string {
  const missing = [
    row.level === null &&
      (row.quantity === null
        ? 'counter'
        : row.openOneMeasured && !row.openLevel && 'open one'),
    row.storageQuarters == null && 'storage',
  ].filter(Boolean);
  const words = missing.join(' and ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What staff did not count is only what should be left (ADR 0041). */
function estimateFacts(
  row: RestockStatusRow,
  estimate: StockEstimate,
  Level: LevelValue,
): ReactNode[] {
  const { missingPlace, notCountedOn, mayBeTooHighFor } = estimate;
  return [
    ...(missingPlace ? countedHalf(row, Level) : []),
    `${missingPlace ? `${notCountedPlace(row)} not` : 'Not'} counted on ${formatDayAndMonth(notCountedOn)}`,
    `${missingPlace ? 'Expected in total' : 'Expected'}: ${leftWords(estimate.parts, {
      unit: row.unit ?? 'pcs',
      baseUnit: row.baseUnit ?? null,
      fullSize: row.fullSize ?? null,
      packName: row.packName ?? null,
      packSize: row.packSize ?? null,
    })}`,
    mayBeTooHighFor.length > 0 &&
      estimate.parts > 0 &&
      `May be too high. No recipe: ${firstName(mayBeTooHighFor)}`,
    estimate.buy && row.buyReason === 'STORAGE_LOW'
      ? `Storage was below your limit on ${formatDayAndMonth(row.countedOn!)}`
      : estimate.storageLimitNotChecked &&
        'Cannot check your storage limit. Count the storage.',
  ];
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
  const { quantity, unit } = buyOf(row)!;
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

/** Without its size, the app cannot say how much, or if it is enough. */
const needsSize = (row: RestockStatusRow) =>
  row.reason === 'SIZE_MISSING' || buyOf(row)?.quantity === null;

function ItemLink({
  row,
  children,
}: {
  row: RestockStatusRow;
  children: ReactNode;
}) {
  return (
    <Link
      to={`/inventory/items/${encodeURIComponent(row.inventoryItemId)}/edit`}
    >
      {children}
    </Link>
  );
}

function buyReasonWords(
  row: RestockStatusRow,
  forOwner: boolean,
): string | null {
  if (row.estimate || row.buyReason !== 'STORAGE_LOW') return null;
  if (forOwner) return 'Storage is below your limit';
  return row.reason === 'SIZE_MISSING'
    ? "Storage is below the owner's limit. Ask the owner to enter its size in Inventory"
    : "Storage is below the owner's limit";
}

function RestockItem({
  row,
  today,
  task,
  status = 'ENOUGH',
  why,
  forOwner = false,
  children,
}: {
  row: RestockStatusRow;
  today: string;
  task?: string;
  status?: RestockStatus;
  why?: string | null;
  forOwner?: boolean;
  children?: ReactNode;
}) {
  const Level = forOwner ? StockLevelValue : StaffLevelValue;
  const facts = [
    ...(row.estimate
      ? estimateFacts(row, row.estimate, Level)
      : [
          <>Counter {counterWords(row, Level)}</>,
          `Storage ${storageWords(row)}`,
        ]),
    <>Target {targetWords(row, Level)}</>,
    row.countedOn !== undefined &&
      row.countedOn !== today &&
      `Last counted ${formatDay(row.countedOn)}`,
  ].filter(Boolean);
  return (
    <li className="restock-item">
      <div className="restock-item-head">
        <h3>{itemName(row)}</h3>
        <StatusBadge status={status} />
        {row.estimate && <Badge tone="information">Estimate</Badge>}
        {task && <p className="restock-item-task">{task}</p>}
      </div>
      <p className="restock-item-facts">
        <span className="restock-facts">
          {why && <span className="restock-fact">{why}</span>}
          {facts.map((fact, index) => (
            <span className="restock-fact" key={index}>
              {(why || index > 0) && (
                <span className="restock-dot"> · </span>
              )}
              {fact}
            </span>
          ))}
        </span>
      </p>
      {children}
    </li>
  );
}

function RestockSection({
  id,
  title,
  description,
  empty,
  rows,
  isWide = false,
  children,
}: {
  id: string;
  title: string;
  description: string;
  empty?: string;
  rows: RestockStatusRow[];
  /** Nothing stands beside it. */
  isWide?: boolean;
  children: ReactNode;
}) {
  const isEmpty = rows.length === 0;
  const width = isEmpty ? 'is-empty' : isWide ? 'is-wide' : '';
  return (
    <section
      className={`restock-section ${width}`.trim()}
      aria-labelledby={id}
    >
      <h2 id={id} tabIndex={-1}>
        {title} <span className="restock-section-number">{rows.length}</span>
      </h2>
      {isEmpty ? (
        <p className="restock-empty">{empty}</p>
      ) : (
        <>
          <p className="restock-section-about">{description}</p>
          {children}
        </>
      )}
    </section>
  );
}

function UnknownItems({
  rows,
  forOwner,
}: {
  rows: RestockStatusRow[];
  forOwner: boolean;
}) {
  const groups = new Map<MissingStep, RestockStatusRow[]>();
  for (const row of rows) {
    const missing = missingStep(row);
    groups.set(missing, [...(groups.get(missing) ?? []), row]);
  }
  return (
    <ul className="restock-list">
      {[...groups].map(([{ title, step, ownerStep }, items]) => (
        <li key={title} className="restock-reason">
          <strong>
            {title} ({items.length}).
          </strong>{' '}
          {forOwner && ownerStep ? ownerStep : step}{' '}
          {items.map((row, index) => (
            <span key={row.inventoryItemId}>
              {forOwner && ownerStep ? (
                <ItemLink row={row}>{itemName(row)}</ItemLink>
              ) : (
                itemName(row)
              )}
              {(row.status === 'URGENT' || row.status === 'LOW') && ' '}
              <StatusBadge status={row.status} />
              {index < items.length - 1 && (
                <span className="restock-reason-comma">, </span>
              )}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}

function goToList(event: MouseEvent<HTMLAnchorElement>) {
  const heading = document.getElementById(event.currentTarget.hash.slice(1));
  if (!heading) return;
  event.preventDefault();
  heading.focus({ preventScroll: true });
  scrollUnderHeader(heading);
}

/** The owner buys and enters what is missing. Refilling is work for staff. */
function RestockLists({
  result,
  forOwner = false,
}: {
  result: RestockStatusResult;
  forOwner?: boolean;
}) {
  const today = result.businessDay.businessDate ?? shopDate();
  const { rows } = result;
  const { refill, buy, unknown, probablyEnough, enough } = restockLists(rows);
  const old = forOwner ? oldCount(result, shopDate()) : null;
  const canCheckAll =
    !rows.some((row) => isUnknown(row) && !row.estimate) &&
    probablyEnough.length === 0 &&
    !old;
  const nothing = (what: string) =>
    canCheckAll
      ? `Nothing to ${what}.`
      : `Nothing to ${what} among the items we can check.`;
  const nothingToBuy = old?.all ? old.words : nothing('buy');
  const oldRows = old && !old.all ? old.rows : [];
  const hasOther =
    oldRows.length > 0 || unknown.length > 0 || probablyEnough.length > 0;
  const link = (
    id: string,
    words: string,
    items: RestockStatusRow[],
  ) => (
    <a href={`#${id}`} onClick={goToList}>
      {words} {items.length}
    </a>
  );

  return (
    <>
      <p className="restock-source">
        From the {result.selectedPhase === 'close' ? 'closing' : 'opening'}{' '}
        count of {formatDateTime(result.selectedCountRecordedAt!)}.{' '}
        {forOwner
          ? 'Sales, deliveries and refills change a counted item only at the next count.'
          : 'This list is only to read. Record deliveries in Deliveries & Wastage. An item changes here when it is counted again.'}
        {rows.some((row) => row.estimate) &&
          ' Estimate: staff did not count all of it, so the app works out the rest from the last full count, the sales and the deliveries.'}
      </p>
      {old?.all && buy.length > 0 && (
        <p className="restock-old-count">{old.words}</p>
      )}
      {(!forOwner || hasOther) && (
        <nav
          className="restock-links"
          aria-label={forOwner ? 'Parts of the Buy list' : 'Restock lists'}
        >
          {!forOwner && link('restock-refill', 'Refill', refill)}
          {link('restock-buy', 'Buy', buy)}
          {oldRows.length > 0 && link('restock-old', 'Count again', oldRows)}
          {probablyEnough.length > 0 &&
            link('restock-estimate', 'Probably enough', probablyEnough)}
          {unknown.length > 0 &&
            link('restock-unknown', 'Cannot tell', unknown)}
        </nav>
      )}
      <div className="restock-parts">
        {!forOwner && (
          <RestockSection
            id="restock-refill"
            title="Refill the counter"
            description="Storage has these. Bring them to the counter."
            empty={nothing('refill')}
            rows={refill}
            isWide={buy.length === 0}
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
        )}
        <RestockSection
          id="restock-buy"
          title="Buy"
          description="The shop does not have enough of these."
          empty={nothingToBuy}
          rows={buy}
          isWide={forOwner ? !hasOther : refill.length === 0}
        >
          <ul className="restock-list">
            {buy.map((row) => (
              <RestockItem
                key={row.inventoryItemId}
                row={row}
                today={today}
                status={buyOf(row)!.status}
                task={buyWords(row)}
                why={buyReasonWords(row, forOwner)}
                forOwner={forOwner}
              >
                {forOwner && needsSize(row) && (
                  <p className="restock-item-link">
                    <ItemLink row={row}>Enter the size of {itemName(row)}</ItemLink>
                  </p>
                )}
              </RestockItem>
            ))}
          </ul>
        </RestockSection>
        {hasOther && (
          <div
            className={`restock-other ${forOwner && buy.length > 0 ? '' : 'is-wide'}`.trim()}
          >
            {oldRows.length > 0 && (
              <RestockSection
                id="restock-old"
                title="Count again"
                description={`${oldRows.length === 1 ? 'This item was' : 'These items were'} ${OLD_COUNT_WORDS}.`}
                rows={oldRows}
              >
                <ul className="restock-list">
                  <li className="restock-reason">
                    <strong>Old count ({oldRows.length}).</strong> Count{' '}
                    {oldRows.length === 1 ? 'this' : 'these'} again:{' '}
                    {oldRows.map((row, index) => (
                      <span key={row.inventoryItemId}>
                        {itemName(row)} ({formatDayAndMonth(row.countedOn)})
                        {index < oldRows.length - 1 && (
                          <span className="restock-reason-comma">, </span>
                        )}
                      </span>
                    ))}
                  </li>
                </ul>
              </RestockSection>
            )}
            {probablyEnough.length > 0 && (
              <RestockSection
                id="restock-estimate"
                title="Probably enough"
                description="Not fully counted, so this is an estimate. Include these in the next count."
                rows={probablyEnough}
              >
                <ul className="restock-list">
                  {probablyEnough.map((row) => (
                    <RestockItem
                      key={row.inventoryItemId}
                      row={row}
                      today={today}
                      forOwner
                    />
                  ))}
                </ul>
              </RestockSection>
            )}
            {unknown.length > 0 && (
              <RestockSection
                id="restock-unknown"
                title="Cannot tell yet"
                description="These need one more step before the app can say what to buy."
                rows={unknown}
              >
                <UnknownItems rows={unknown} forOwner={forOwner} />
              </RestockSection>
            )}
          </div>
        )}
      </div>
      {!forOwner && enough.length > 0 && (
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

/** Loads the stock. An answer without the lists counts as failed. */
export function RestockLoader({
  failed,
  forOwner,
}: {
  failed: string;
  forOwner?: boolean;
}) {
  const [result, setResult] = useState<RestockStatusResult | null>(null);
  const [state, setState] = useState<'loading' | 'failed' | 'ready'>('loading');
  /** The last read failed, and the list before it is still here. */
  const [isOld, setIsOld] = useState(false);
  const isReady = useRef(false);
  const latestLoad = useRef(0);

  const load = useCallback(async () => {
    const thisLoad = ++latestLoad.current;
    if (!isReady.current) setState('loading');
    try {
      const next = await (forOwner ? getBuyList() : getRestockStatus());
      if (thisLoad !== latestLoad.current) return;
      isReady.current = hasLists(next);
      setResult(next);
      setState(isReady.current ? 'ready' : 'failed');
      setIsOld(false);
    } catch {
      if (thisLoad !== latestLoad.current) return;
      if (isReady.current) setIsOld(true);
      else setState('failed');
    }
  }, [forOwner]);
  useCheckOnReturn(load);

  const old = isOld && (
    <Notice
      tone="danger"
      title="The list could not be loaded again, so it may be out of date."
    >
      <Button onClick={() => void load()}>Try again</Button>
    </Notice>
  );

  if (forOwner && state === 'loading') return <Loading label="Loading stock…" />;
  if (forOwner && (state === 'failed' || !result)) {
    return (
      <Notice tone="danger" title={`${failed} Try again.`}>
        <Button onClick={() => void load()}>
          Try again
        </Button>
      </Notice>
    );
  }
  if (forOwner && !result?.hasCount) {
    return (
      <>
        {old}
        <Panel>
          <EmptyState title="No stock count has been saved yet." />
        </Panel>
      </>
    );
  }
  if (state === 'loading') return <p role="status">Loading stock…</p>;
  if (state === 'failed' || !result) {
    return (
      <div className="staff-inventory-blocking" role="alert">
        <p>{failed} Try again.</p>
        <Button onClick={() => void load()}>
          Try again
        </Button>
      </div>
    );
  }
  return (
    <>
      {old}
      {result.hasCount ? (
        <RestockLists result={result} forOwner={forOwner} />
      ) : (
        <div className="staff-inventory-blocking" role="status">
          <p>No stock count has been saved yet.</p>
        </div>
      )}
    </>
  );
}

export function RestockStatusPage() {
  useEffect(() => {
    document.title = 'Restock · UCM Coffee Studio';
  }, []);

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
        <RestockLoader failed="Restock status could not be loaded." />
      </section>
    </main>
  );
}
