import { useEffect, useRef, useState } from 'react';
import {
  type GuideAnswers,
  type GuideLineSizes,
  type IngredientGuideReport,
  type IngredientGuideRow,
  PARTS_PER_BASE_UNIT,
} from '@coffee-shop/shared';
import { Link } from 'react-router-dom';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/DataTable';
import { formatDay } from '../ui/format';
import { Loading, Notice } from '../ui/Notice';
import { Panel } from '../ui/Panel';
import { getIngredientGuide } from './api';
import { amountWords } from './delivery-words';
import {
  acceptedAdvice,
  adviceWords,
  dayMark,
  dayWords,
  differenceWords,
  exactWords,
  noteWords,
  sharedWithoutRecipe,
  suggestedWords,
  weekWords,
} from './ingredient-words';
import { StockLevelValue } from './StockLevelValue';
import { packAmount } from './stock-words';
import './ingredient-guide.css';

const TITLE = 'Ingredients: expected and counted';

const NO_FIGURES = {
  NO_DAY: { title: 'The shop was not open on this day', text: null },
  DAY_OPEN: {
    title: 'No figures yet',
    text: 'They are saved when the day is closed.',
  },
  BEFORE_GUIDE: {
    title: 'No figures for this day',
    text: 'It was closed before the app kept them.',
  },
};

type Days = IngredientGuideReport['days'];

/** The last days that were closed, with what this item did on each. */
function weekOf({ recent }: IngredientGuideRow, days: Days) {
  return days.map(({ businessDate, state }) => {
    const day = recent.find((one) => one.businessDate === businessDate);
    return { businessDate, mark: dayMark(day), words: dayWords(day, state) };
  });
}

const adviceOf = (row: IngredientGuideRow, days: Days) =>
  adviceWords(weekOf(row, days).map(({ mark }) => mark));

/**
 * Gaps first, the largest share of the expected amount on top. Then a difference
 * that comes back, then what has no answer, then the rest.
 */
function rank(row: IngredientGuideRow, days: Days): number {
  if (row.isGap) {
    const oneFull = row.fullSize! * PARTS_PER_BASE_UNIT;
    return -Math.abs(row.gapParts!) / Math.max(row.expected!.parts, oneFull);
  }
  if (adviceOf(row, days) !== null || acceptedAdvice(row) !== null) return 1;
  return row.isGap === null ? 2 : 3;
}

/** The owner's table of ingredients, for one closed day (ADR 0038). */
export function IngredientGuidePanel({ businessDate }: { businessDate: string }) {
  const [loaded, setLoaded] = useState<{
    date: string;
    report: IngredientGuideReport | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let current = true;
    setLoaded(null);
    getIngredientGuide(businessDate).then(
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
    <Panel
      className="ingredient-guide"
      headingRef={title}
      title={TITLE}
      help="Expected is what should be left after closing: the last count, plus new stock, minus wastage and what the recipes used. At closing, staff see only a suggestion for the counter, never these amounts."
    >
      {shown === null ? (
        <Loading label="Loading ingredients…" />
      ) : shown.report === null ? (
        <Notice tone="danger" title="The ingredients could not be loaded.">
          <Button
            onClick={() => {
              setAttempt((current) => current + 1);
              // This button goes away.
              title.current?.focus();
            }}
          >
            Try again
          </Button>
        </Notice>
      ) : (
        <Figures report={shown.report} />
      )}
    </Panel>
  );
}

function Figures({ report }: { report: IngredientGuideReport }) {
  if (report.state === 'NOT_SAVED') {
    return (
      <Notice
        tone="danger"
        title="The figures of this day could not be saved."
      >
        <p>
          The closing itself is saved. You do not need to do anything. The next
          closed day is worked out from the last count.
        </p>
      </Notice>
    );
  }
  if (report.state !== 'SAVED') {
    const { title, text } = NO_FIGURES[report.state];
    return <EmptyState title={title}>{text && <p>{text}</p>}</EmptyState>;
  }
  if (report.rows.length === 0) return <EmptyState title="No ingredients yet" />;

  const inNoRecipe = report.rows.filter(({ reason }) => reason === 'NOT_IN_RECIPE');
  const rows = report.rows
    .filter(({ reason }) => reason !== 'NOT_IN_RECIPE')
    .sort((one, other) => rank(one, report.days) - rank(other, report.days));
  if (rows.length === 0) {
    return (
      <EmptyState title="No recipes yet">
        <p>
          Open a drink in <Link to="/catalog/products">Products</Link> and enter its
          ingredients. The expected amounts start on the next closed day.
        </p>
      </EmptyState>
    );
  }
  const shared = sharedWithoutRecipe(rows);
  return (
    <div className="ui-panel-body">
      {shared.length > 0 && (
        <p>
          Expected amounts may be too high, so a shortage may be smaller than shown.
          Sold without a recipe: {shared.join(', ')}. In{' '}
          <Link to="/catalog/products?recipe=no-list">Products</Link>, add a recipe or
          tick “This product uses no ingredients”. Days already closed do not change.
        </p>
      )}
      {/* On a phone the rows are stacked, which would hide the table from
          screen readers without these roles. */}
      <table role="table" aria-label={TITLE}>
        <thead role="rowgroup">
          <tr role="row">
            {COLUMNS.map((name) => (
              <th role="columnheader" scope="col" key={name}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => (
            <IngredientRow
              key={row.inventoryItemId}
              row={row}
              days={report.days}
              shared={shared}
            />
          ))}
        </tbody>
      </table>
      <p aria-hidden="true">− short, + over, = no clear difference, · not compared</p>
      {inNoRecipe.length > 0 && (
        <p>In no recipe: {inNoRecipe.map(({ itemName }) => itemName).join(', ')}.</p>
      )}
    </div>
  );
}

const COLUMNS = [
  'Item',
  'Counted',
  'Expected',
  'Difference',
  'Note',
  'Last 7 days open',
];
const MISSING_PLACES = {
  COUNTER: 'Counter not counted',
  STORAGE: 'Storage not counted',
};

function IngredientRow({
  row,
  days,
  shared,
}: {
  row: IngredientGuideRow;
  days: Days;
  shared: string[];
}) {
  const notes = noteWords(row, shared, [
    adviceOf(row, days),
    acceptedAdvice(row),
  ]);
  const suggested = suggestedWords(row);
  return (
    <tr role="row">
      <th role="rowheader" scope="row">
        <Link
          to={`/inventory/items/${encodeURIComponent(row.inventoryItemId)}/edit`}
        >
          {row.itemName}
        </Link>
      </th>
      <td role="cell" data-label="Counted">
        {row.counted !== null ? (
          <Amount answers={row.counted} sizes={row} />
        ) : row.missingPlace !== null ? (
          MISSING_PLACES[row.missingPlace]
        ) : (
          'Not counted'
        )}
        {suggested && <p className="ingredient-guide-suggested">{suggested}</p>}
      </td>
      <td role="cell" data-label="Expected">
        {row.expected === null ? (
          'No number'
        ) : (
          <Amount answers={row.expected} sizes={row} />
        )}
      </td>
      <td role="cell" data-label="Difference">
        {row.gapParts === null ? (
          'Not known'
        ) : (
          <span className={row.isGap ? 'ingredient-guide-gap' : undefined}>
            {differenceWords(row.gapParts, row.isGap!, row)}
          </span>
        )}
      </td>
      <td role="cell" data-label="Note" className="ingredient-guide-notes">
        <div>
          {notes.map((note) => (
            <span key={note}>{note}</span>
          ))}
        </div>
      </td>
      <td role="cell" data-label="Last 7 days open">
        <LastDays row={row} days={days} />
      </td>
    </tr>
  );
}

/** The answers as staff give them, and the total in ml, g or pieces. */
function Amount({
  answers: { parts, quantity, level, storageQuarters, storageByPack },
  sizes,
}: {
  answers: GuideAnswers;
  sizes: GuideLineSizes;
}) {
  const storage = storageByPack
    ? packAmount(storageQuarters, sizes.packName)
    : amountWords(storageQuarters / 4, sizes.unit);
  // For pieces the two places say it all.
  const isTotalNews = parts !== null && parts >= 0 && sizes.fullSize !== 1;
  return (
    <div className="ingredient-guide-answer">
      <span>
        {quantity !== null && amountWords(quantity, sizes.unit)}
        {quantity !== null && level !== null && ', open one: '}
        {level !== null && <StockLevelValue level={level} />}
      </span>
      {storageQuarters > 0 && <span>{storage} in storage</span>}
      {isTotalNews && (
        <small>{exactWords(parts, sizes)} in total</small>
      )}
    </div>
  );
}

const MARKS = { short: '−', over: '+', same: '=', none: '·' };

function LastDays({ row, days }: { row: IngredientGuideRow; days: Days }) {
  const week = weekOf(row, days);
  return (
    <details className="ingredient-guide-days">
      <summary>
        <span className="sr-only">Last 7 days open, {row.itemName}: </span>
        <span className="ingredient-guide-strip" aria-hidden="true">
          {week.map(({ businessDate, mark }) => (
            <span key={businessDate} data-mark={mark}>
              {MARKS[mark]}
            </span>
          ))}
        </span>
        <span>{weekWords(week.map(({ mark }) => mark))}</span>
      </summary>
      <ul>
        {week.map(({ businessDate, words }) => (
          <li key={businessDate}>
            <span>{formatDay(businessDate)}</span>
            <span>{words}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
