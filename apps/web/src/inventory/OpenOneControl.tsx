import type { StockCountPhase, StockLevel } from '@coffee-shop/shared';
import { unitWord } from './delivery-words';
import { LevelChoice } from './LevelChoice';
import { useLevelView } from './LevelViewSwitch';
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
  const [view] = useLevelView();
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
      <LevelChoice
        idPrefix={`${phase}-${itemId}-open`}
        view={view}
        value={value}
        disabled={disabled}
        onChange={onChange}
      />
    </fieldset>
  );
}
