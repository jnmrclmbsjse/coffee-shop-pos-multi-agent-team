import { useEffect, useState } from 'react';
import type {
  GuideAnswers,
  GuideLineSizes,
  IngredientGuideReport,
  IngredientGuideRow,
} from '@coffee-shop/shared';
import { Button } from '../ui/Button';
import { formatDay } from '../ui/format';
import { getIngredientGuide } from './api';
import { amountWords } from './delivery-words';
import {
  comesBack,
  dayMark,
  dayWords,
  differenceWords,
  exactWords,
  noteWords,
  weekWords,
} from './ingredient-words';
import { StockLevelValue } from './StockLevelValue';
import { packAmount } from './stock-words';
import './ingredient-guide.css';

const NO_FIGURES = {
  NO_DAY: 'The shop was not open on this day.',
  DAY_OPEN: 'The figures are saved when the day is closed.',
  BEFORE_GUIDE: 'This day was closed before the guide started.',
};

/** Gaps first, the largest on top. Then what has no answer, then the rest. */
function rank({ isGap, gapParts, fullSize }: IngredientGuideRow): number {
  if (isGap) return -Math.abs(gapParts!) / fullSize!;
  return isGap === null ? 1 : 2;
}

/** The owner's table of ingredients, for one closed day (ADR 0038). */
export function IngredientGuidePanel({ businessDate }: { businessDate: string }) {
  const [loaded, setLoaded] = useState<{
    date: string;
    report: IngredientGuideReport | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);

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
    <section className="ingredient-guide" aria-labelledby="ingredient-guide-title">
      <header>
        <h2 id="ingredient-guide-title">Ingredients: expected and counted</h2>
        <p>
          Expected is the last count, plus new stock, minus wastage and what the
          recipes used. Only you can see this.
        </p>
      </header>
      {shown === null ? (
        <p>Loading ingredients…</p>
      ) : shown.report === null ? (
        <div className="ingredient-guide-error" role="alert">
          <p>The ingredients could not be loaded.</p>
          <Button onClick={() => setAttempt((current) => current + 1)}>
            Try again
          </Button>
        </div>
      ) : (
        <Figures report={shown.report} />
      )}
    </section>
  );
}

function Figures({ report }: { report: IngredientGuideReport }) {
  if (report.state === 'NOT_SAVED') {
    return (
      <p className="ingredient-guide-error" role="alert">
        The figures of this day could not be saved. The closing itself is saved.
      </p>
    );
  }
  if (report.state !== 'SAVED') return <p>{NO_FIGURES[report.state]}</p>;
  if (report.rows.length === 0) return <p>There are no ingredients yet.</p>;

  const inNoRecipe = report.rows.filter(({ reason }) => reason === 'NOT_IN_RECIPE');
  const rows = report.rows
    .filter(({ reason }) => reason !== 'NOT_IN_RECIPE')
    .sort((one, other) => rank(one) - rank(other));
  if (rows.length === 0) {
    return (
      <p>
        No recipes yet. Enter the ingredients of your drinks, and the expected
        amounts start on the next closed day.
      </p>
    );
  }
  return (
    <>
      {/* On a phone the rows are stacked, which would hide the table from
          screen readers without these roles. */}
      <table role="table" aria-labelledby="ingredient-guide-title">
        <thead role="rowgroup">
          <tr role="row">
            {['Item', 'Expected', 'Counted', 'Difference', 'Note', 'Last days'].map(
              (name) => (
                <th role="columnheader" scope="col" key={name}>
                  {name}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => (
            <IngredientRow key={row.inventoryItemId} row={row} days={report.days} />
          ))}
        </tbody>
      </table>
      {inNoRecipe.length > 0 && (
        <p>In no recipe: {inNoRecipe.map(({ itemName }) => itemName).join(', ')}.</p>
      )}
    </>
  );
}

const COUNT_STATES = { NOT_COUNTED: 'Not counted', HALF_COUNTED: 'Half counted' };

function IngredientRow({
  row,
  days,
}: {
  row: IngredientGuideRow;
  days: IngredientGuideReport['days'];
}) {
  const notes = noteWords(row);
  return (
    <tr role="row">
      <th role="rowheader" scope="row">
        {row.itemName}
      </th>
      <td role="cell" data-label="Expected">
        {row.expected === null ? (
          'No number'
        ) : (
          <Amount answers={row.expected} sizes={row} />
        )}
      </td>
      <td role="cell" data-label="Counted">
        {row.counted !== null ? (
          <Amount answers={row.counted} sizes={row} />
        ) : (
          row.state !== 'COUNTED' && COUNT_STATES[row.state]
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
      <td role="cell" data-label="Last days">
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

function LastDays({
  row,
  days,
}: {
  row: IngredientGuideRow;
  days: IngredientGuideReport['days'];
}) {
  const week = days.map(({ businessDate, state }) => {
    const day = row.recent.find((one) => one.businessDate === businessDate);
    return { businessDate, mark: dayMark(day), words: dayWords(day, state) };
  });
  const marks = week.map(({ mark }) => mark);
  return (
    <details className="ingredient-guide-days">
      <summary>
        <span className="ingredient-guide-strip" aria-hidden="true">
          {week.map(({ businessDate, mark }) => (
            <span key={businessDate} data-mark={mark}>
              {MARKS[mark]}
            </span>
          ))}
        </span>
        <span>{weekWords(marks)}</span>
      </summary>
      <ul>
        {week.map(({ businessDate, words }) => (
          <li key={businessDate}>
            <span>{formatDay(businessDate)}</span>
            <span>{words}</span>
          </li>
        ))}
      </ul>
      {comesBack(marks) && (
        <p>The same difference comes back. Check the recipe.</p>
      )}
    </details>
  );
}
