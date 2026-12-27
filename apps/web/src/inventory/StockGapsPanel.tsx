import { useEffect, useState } from 'react';
import type {
  StockGapCount,
  StockGapRow,
  StockGapsReport,
} from '@coffee-shop/shared';
import { Button } from '../ui/Button';
import { getStockGaps } from './api';
import { countWords, gapWords, reasonWords } from './gap-words';
import './stock-gaps-panel.css';

const items = (count: number, one: string, more: string) =>
  `${count} ${count === 1 ? `item ${one}` : `items ${more}`}.`;

const wasChanged = ({ firstQty, countedQty }: StockGapRow) =>
  firstQty !== null && firstQty !== countedQty;

const needsALook = (row: StockGapRow) =>
  row.state !== 'COUNTED' ||
  (row.gapQty !== null && row.gapQty !== 0) ||
  row.laterExpectedQty !== null ||
  wasChanged(row);

/** The owner's table of gaps in cups and lids, for one business day. */
export function StockGapsPanel({ businessDate }: { businessDate: string }) {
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

  // The first render of another day still has the answer for the last one.
  const shown = loaded?.date === businessDate ? loaded : null;
  return (
    <section className="stock-gaps" aria-labelledby="stock-gaps-title">
      <header>
        <h2 id="stock-gaps-title">Gaps in cups and lids</h2>
        <p>Counter and storage together, compared with the expected number.</p>
      </header>
      {shown === null ? (
        <p>Loading gaps…</p>
      ) : shown.report === null ? (
        <div className="stock-gaps-error" role="alert">
          <p>The gaps could not be loaded.</p>
          <Button onClick={() => setAttempt((current) => current + 1)}>
            Try again
          </Button>
        </div>
      ) : shown.report.counts.length === 0 ? (
        <p>No count to compare on this day.</p>
      ) : (
        shown.report.counts.map((count) => (
          <GapsOfCount key={count.phase} count={count} />
        ))
      )}
    </section>
  );
}

function GapsOfCount({ count }: { count: StockGapCount }) {
  const rows = count.rows.filter(needsALook);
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

function GapRow({ row }: { row: StockGapRow }) {
  const isSkipped = row.state !== 'COUNTED';
  const hasGap = row.gapQty !== null && row.gapQty !== 0;
  return (
    <tr role="row">
      <th role="rowheader" scope="row">
        {row.size ? `${row.itemName} · ${row.size}` : row.itemName}
        {wasChanged(row) && (
          <span className="stock-gaps-note">
            {row.countedQty === null
              ? `Staff typed ${countWords(row.firstQty!)} and saw the expected number, but did not save this item.`
              : `Staff first typed ${countWords(row.firstQty!)}, and changed it after seeing the expected number.`}
          </span>
        )}
        {row.laterExpectedQty !== null && (
          <span className="stock-gaps-note">
            With later changes to sales or stock, expected is now{' '}
            {countWords(row.laterExpectedQty)}.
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
          : `${isSkipped ? 'About ' : ''}${countWords(row.expectedQty)}`}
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
        {row.reason !== null
          ? reasonWords(row.reason, row.reasonNotes)
          : row.gapQty === 0
            ? 'Not needed'
            : row.reasonAsked
              ? 'No reason given'
              : 'Not asked'}
      </td>
    </tr>
  );
}
