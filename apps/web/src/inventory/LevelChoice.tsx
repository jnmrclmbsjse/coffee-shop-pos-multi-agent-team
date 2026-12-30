import type { StockLevel } from '@coffee-shop/shared';
import { LevelDrawing } from './LevelDrawing';
import type { LevelView } from './LevelViewSwitch';
import {
  SHORT_LEVEL_NAMES,
  STOCK_LEVEL_NAMES,
  STOCK_LEVELS,
} from './stock-levels';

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
  suggested = null,
  disabled = false,
  onChange,
}: {
  /** Unique on the page. The ids are `<idPrefix>-<level>`. */
  idPrefix: string;
  view: LevelView | 'both';
  value: string | undefined;
  /** Marked, and not chosen (ADR 0041). */
  suggested?: StockLevel | null;
  disabled?: boolean;
  onChange: (level: StockLevel) => void;
}) {
  return (
    <div className={`level-choice level-choice--${view}`}>
      {HALVES.map((levels) => (
        <div className="level-choice-half" key={levels[0]}>
          {levels.map((level) => {
            const id = `${idPrefix}-${level}`;
            const isSuggested = level === suggested && level !== value;
            return (
              <div
                className={`level-option${isSuggested ? ' is-suggested' : ''}`}
                key={level}
              >
                <input
                  id={id}
                  type="radio"
                  name={`${idPrefix}-level`}
                  value={level}
                  checked={value === level}
                  disabled={disabled}
                  onChange={() => onChange(level)}
                />
                <label htmlFor={id}>
                  {view !== 'words' && <LevelDrawing level={level} />}
                  <LevelName level={level} short={view === 'pictures'} />
                  {isSuggested && (
                    <span className="level-option-suggested">
                      <span className="sr-only">, </span>Suggested
                    </span>
                  )}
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
