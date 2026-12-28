import { useEffect, useRef } from 'react';
import type { StockLevel } from '@coffee-shop/shared';
import { LevelDrawing } from './LevelDrawing';
import type { LevelView } from './LevelViewSwitch';
import {
  SHORT_LEVEL_NAMES,
  STOCK_LEVEL_NAMES,
  STOCK_LEVELS,
} from './stock-levels';

/** Rows get another height with the view. A tap aimed before that is dropped. */
const SETTLE_MS = 400;

const HALVES = [STOCK_LEVELS.slice(0, 4), STOCK_LEVELS.slice(4)];

function LevelName({ level, short }: { level: StockLevel; short: boolean }) {
  const name = STOCK_LEVEL_NAMES[level];
  const shown = short ? SHORT_LEVEL_NAMES[level] : name;
  if (shown === name) return <span>{name}</span>;
  return (
    <>
      <span className="level-option-fraction" aria-hidden="true">
        {shown}
      </span>
      <span className="sr-only">{name}</span>
    </>
  );
}

/**
 * The eight levels as one radio group. Put it in a fieldset whose legend names
 * the item. `both` is for the owner: the drawing and the full name.
 */
export function LevelChoice({
  idPrefix,
  view,
  value,
  disabled = false,
  onChange,
}: {
  /** Unique on the page. The ids are `<idPrefix>-<level>`. */
  idPrefix: string;
  view: LevelView | 'both';
  value: string | undefined;
  disabled?: boolean;
  onChange: (level: StockLevel) => void;
}) {
  const shownView = useRef(view);
  const changedAt = useRef(-Infinity);
  useEffect(() => {
    if (shownView.current === view) return;
    shownView.current = view;
    changedAt.current = Date.now();
  }, [view]);

  return (
    <div className={`level-choice level-choice--${view}`}>
      {HALVES.map((levels) => (
        <div className="level-choice-half" key={levels[0]}>
          {levels.map((level) => {
            const id = `${idPrefix}-${level}`;
            return (
              <div className="level-option" key={level}>
                <input
                  id={id}
                  type="radio"
                  name={`${idPrefix}-level`}
                  value={level}
                  checked={value === level}
                  disabled={disabled}
                  onChange={() => {
                    if (Date.now() - changedAt.current >= SETTLE_MS) onChange(level);
                  }}
                />
                <label htmlFor={id}>
                  {view !== 'words' && <LevelDrawing level={level} />}
                  <LevelName level={level} short={view === 'pictures'} />
                  <LevelTick />
                </label>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function LevelTick() {
  return (
    <svg
      className="level-tick"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m3 8.5 3.2 3.2L13 5" />
    </svg>
  );
}
