import { useEffect, useState, type Ref } from 'react';
import type {
  LaterStockChange,
  StockGapCount,
  StockGapRow,
  StockGapSeen,
  StockGapsReport,
} from '@coffee-shop/shared';
import { Button } from '../ui/Button';
import { formatTime } from '../ui/format';
import { Loading, Notice } from '../ui/Notice';
import { Panel } from '../ui/Panel';
import { getStockGaps } from './api';
import {
  countWords,
  gapWords,
  NUMBER_NOT_LOADED,
  reasonWords,
} from './gap-words';
import './stock-gaps-panel.css';

const items = (count: number, one: string, more: string) =>
  `${count} ${count === 1 ? `item ${one}` : `items ${more}`}.`;

const wasChanged = ({ firstQty, countedQty }: StockGapRow) =>
  firstQty !== null && firstQty !== countedQty;

const hadEarlierGap = ({ earlierCountGapQty }: StockGapRow) =>
  (earlierCountGapQty ?? null) !== null;

const sawAnotherNumber = ({ firstExpectedQty }: StockGapRow) =>
  (firstExpectedQty ?? null) !== null;

const LATER_CHANGE_WORDS: Record<LaterStockChange, string> = {
  SALE_ENTERED: 'With a sale that was entered later',
  SALE_VOIDED: 'With a sale that was voided later',
  DELIVERY: 'With a delivery that was entered or changed later',
  WASTAGE: 'With wastage that was entered or changed later',
};

const needsALook = (row: StockGapRow) =>
  row.state !== 'COUNTED' ||
  (row.gapQty !== null && row.gapQty !== 0) ||
  row.laterExpectedQty !== null ||
  hadEarlierGap(row) ||
  sawAnotherNumber(row) ||
  wasChanged(row);

/** What the owner should see first comes first. */
function rank(row: StockGapRow): number {
  if (row.gapQty !== null && row.gapQty !== 0) return 0;
  if (
    wasChanged(row) ||
    row.laterExpectedQty !== null ||
    hadEarlierGap(row) ||
    sawAnotherNumber(row)
  ) {
    return 1;
  }
  return row.state === 'HALF_COUNTED' ? 2 : 3;
}

const itemName = ({
  itemName: name,
  size,
}: {
  itemName: string;
  size: string | null;
}) => (size ? `${name} · ${size}` : name);

/** The owner's table of gaps in cups and lids, for one business day. */
export function StockGapsPanel({
  businessDate,
  headingRef,
  onAnswered,
}: {
  businessDate: string;
  headingRef?: Ref<HTMLHeadingElement>;
  /** Runs when the gaps, or their error, are on screen. */
  onAnswered?: (businessDate: string) => void;
}) {
  const [loaded, setLoaded] = useState<{
    date: string;
    report: StockGapsReport | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setLoaded(null);
    getStockGaps(businessDate).then(
      (report) => current && setLoaded({ date: businessDate, report }),
      () => current && setLoaded({ date: businessDate, report: null }),
    );
    return () => {
      current = false;
    };
  }, [businessDate, attempt]);

  useEffect(() => {
    if (loaded) onAnswered?.(loaded.date);
  }, [loaded, onAnswered]);

  // The first render of another day still has the answer for the last one.
  const shown = loaded?.date === businessDate ? loaded : null;
  return (
    <Panel
      className="stock-gaps"
      headingRef={headingRef}
      title="Gaps in cups and lids"
      help="Counter and storage together, compared with the expected number."
    >
      {shown === null ? (
        <Loading label="Loading gaps…" />
      ) : shown.report === null ? (
        <Notice tone="danger" title="The gaps could not be loaded.">
          <Button onClick={() => setAttempt((current) => current + 1)}>
            Try again
          </Button>
        </Notice>
      ) : (
        <>
          {shown.report.seenWithoutCount.map((seen) => (
            <SeenWithoutCount
              key={`${seen.phase} ${seen.items[0]!.seenAt} ${seen.isCountAgain}`}
              seen={seen}
            />
          ))}
          {shown.report.counts.map((count) => (
            <GapsOfCount key={count.phase} count={count} />
          ))}
          {shown.report.counts.length === 0 && (
            <p className="stock-gaps-none">No count to compare on this day.</p>
          )}
        </>
      )}
    </Panel>
  );
}

function SeenWithoutCount({
  seen: { phase, isCountAgain, items: seen },
}: {
  seen: StockGapSeen;
}) {
  let [name, count] =
    phase === 'open' ? ['Opening', 'opening'] : ['Closing', 'closing'];
  if (isCountAgain) [name, count] = ['New closing', 'new closing'];
  return (
    <div className="stock-gaps-count">
      <h3>
        {name} number seen {formatTime(seen[0]!.seenAt)}, no {count} count saved
      </h3>
      <ul>
        {seen.map((item) => (
          <li key={item.inventoryItemId}>
            {itemName(item)}: {countWords(item.firstQty)} typed at{' '}
            {formatTime(item.seenAt)}, then the expected number{' '}
            {countWords(item.expectedQty)} was shown.
          </li>
        ))}
      </ul>
    </div>
  );
}

function GapsOfCount({ count }: { count: StockGapCount }) {
  const rows = count.rows
    .filter(needsALook)
    .sort((one, other) => rank(one) - rank(other));
  const rest = count.rows.filter((row) => !needsALook(row));
  const withoutNumber = rest.filter((row) => row.expectedQty === null).length;
  const withoutGap = rest.length - withoutNumber;
  const titleId = `stock-gaps-${count.phase}`;
  return (
    <div className="stock-gaps-count">
      <h3 id={titleId}>
        {count.phase === 'open' ? 'Opening' : 'Closing'} count by{' '}
        {count.submittedByNameSnapshot}
      </h3>
      {count.isCountAgain && <p>Counted again after the day was reopened.</p>}
      {rows.length > 0 && (
        // On a phone the rows are stacked, which would hide the table from
        // screen readers without these roles.
        <table role="table" aria-labelledby={titleId}>
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">
                Item
              </th>
              <th role="columnheader" scope="col" className="stock-gaps-number">
                Counted
              </th>
              <th role="columnheader" scope="col" className="stock-gaps-number">
                Expected
              </th>
              <th role="columnheader" scope="col">
                Gap
              </th>
              <th role="columnheader" scope="col">
                Reason
              </th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {rows.map((row) => (
              <GapRow key={row.inventoryItemId} row={row} />
            ))}
          </tbody>
        </table>
      )}
      {rest.length > 0 && (
        <p>
          {[
            withoutGap > 0 && items(withoutGap, 'had no gap', 'had no gap'),
            withoutNumber > 0 &&
              items(
                withoutNumber,
                'has no expected number yet',
                'have no expected number yet',
              ),
          ]
            .filter(Boolean)
            .join(' ')}
        </p>
      )}
    </div>
  );
}

function firstCountWords(row: StockGapRow): string {
  const first = `First count: ${countWords(row.firstQty!)}${row.firstSeenAt === null ? '' : ` at ${formatTime(row.firstSeenAt)}`}.`;
  return row.countedQty === null
    ? `${first} The expected number was shown, but this item was not saved.`
    : `${first} Changed to ${countWords(row.countedQty)} after the expected number was shown. A second count is often right.`;
}

function reasonCell(row: StockGapRow): string {
  if (row.reason !== null) return reasonWords(row.reason, row.reasonNotes);
  if (row.state !== 'COUNTED') return 'Needs a count first';
  if (row.gapQty === 0) return 'Not needed';
  if (row.numberNotLoaded) return NUMBER_NOT_LOADED;
  return row.reasonAsked ? 'No reason given' : 'Not asked';
}

function GapRow({ row }: { row: StockGapRow }) {
  const isSkipped = row.state !== 'COUNTED';
  const hasGap = row.gapQty !== null && row.gapQty !== 0;
  return (
    <tr role="row">
      <th role="rowheader" scope="row">
        {itemName(row)}
        {wasChanged(row) && (
          <span className="stock-gaps-note">{firstCountWords(row)}</span>
        )}
        {row.firstExpectedQty != null && (
          <span className="stock-gaps-note">
            Expected was {countWords(row.firstExpectedQty)} when staff first saw
            it.
          </span>
        )}
        {row.laterExpectedQty !== null && (
          <span className="stock-gaps-note">
            {row.laterChange
              ? LATER_CHANGE_WORDS[row.laterChange]
              : 'With later changes to sales or stock'}
            , expected is now {countWords(row.laterExpectedQty)}
            {row.laterExpectedQty === row.countedQty && ': no gap now'}.
          </span>
        )}
        {row.earlierCountGapQty != null && (
          <span className="stock-gaps-note">
            An earlier count of this day:{' '}
            {gapWords(row.earlierCountGapQty, row.unit)}.
          </span>
        )}
      </th>
      <td role="cell" className="stock-gaps-number" data-label="Counted">
        {row.state === 'NOT_COUNTED' && 'Not counted'}
        {row.state === 'HALF_COUNTED' && (
          <>
            Half counted
            <span className="stock-gaps-note">
              {row.missingPlace === 'COUNTER' ? 'Counter' : 'Storage'} not
              counted
            </span>
          </>
        )}
        {!isSkipped && row.countedQty !== null && countWords(row.countedQty)}
      </td>
      <td role="cell" className="stock-gaps-number" data-label="Expected">
        {row.expectedQty === null
          ? 'No number yet'
          : isSkipped
            ? `About ${countWords(row.expectedQty)} (estimate)`
            : countWords(row.expectedQty)}
      </td>
      <td role="cell" data-label="Gap">
        {row.gapQty === null ? (
          'Not known'
        ) : (
          <span className={hasGap ? 'stock-gaps-amount' : undefined}>
            {gapWords(row.gapQty, row.unit)}
          </span>
        )}
      </td>
      <td role="cell" data-label="Reason">
        {reasonCell(row)}
      </td>
    </tr>
  );
}
