import { StockLevel, type StockCountPhase } from '@coffee-shop/shared';
import { formatStockLevel } from '../reporting/format';
import { unitWord } from './delivery-words';
import './open-one.css';

/** How full the open one is, for an item that is counted in full ones. */
export function OpenOneControl({
  phase,
  itemId,
  name,
  unit,
  value,
  disabled,
  onChange,
}: {
  phase: StockCountPhase;
  itemId: string;
  name: string;
  unit: string;
  value: string | undefined;
  disabled: boolean;
  onChange: (level: StockLevel) => void;
}) {
  const helpId = `${phase}-${itemId}-open-help`;
  return (
    <fieldset
      className="staff-level-fieldset staff-open-one"
      aria-describedby={helpId}
    >
      <legend>
        How full is the open {unitWord(unit, 1)}?{' '}
        <span className="sr-only">({name})</span>
      </legend>
      <p id={helpId}>Choose Empty if none is open.</p>
      <div className="staff-level-options">
        {Object.values(StockLevel).map((level) => {
          const id = `${phase}-${itemId}-open-${level}`;
          return (
            <div className="staff-radio-option" key={level}>
              <input
                id={id}
                type="radio"
                name={`${phase}-${itemId}-open`}
                value={level}
                checked={value === level}
                disabled={disabled}
                onChange={() => onChange(level)}
              />
              <label htmlFor={id}>{formatStockLevel(level)}</label>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
