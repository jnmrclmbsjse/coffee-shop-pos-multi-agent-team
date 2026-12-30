import type { StockCountPhase, StockLevel } from '@coffee-shop/shared';
import { unitWord } from './delivery-words';
import { LevelChoice } from './LevelChoice';
import { useLevelView } from './LevelViewSwitch';
import './open-one.css';

export const openOneId = (phase: StockCountPhase, itemId: string) =>
  `${phase}-${itemId}-open`;

/** How full the open one is, for an item that is counted in full ones. */
export function OpenOneControl({
  phase,
  itemId,
  name,
  unit,
  value,
  suggested,
  disabled,
  onChange,
}: {
  phase: StockCountPhase;
  itemId: string;
  name: string;
  unit: string;
  value: string | undefined;
  suggested: StockLevel | null;
  disabled: boolean;
  onChange: (level: StockLevel) => void;
}) {
  const [view] = useLevelView();
  const helpId = `${phase}-${itemId}-open-help`;
  return (
    <fieldset
      id={openOneId(phase, itemId)}
      className="staff-level-fieldset staff-open-one"
      aria-describedby={helpId}
    >
      <legend>
        How full is the open {unitWord(unit, 1)}?{' '}
        <span className="sr-only">({name})</span>
      </legend>
      <p id={helpId}>Choose Empty if none is open.</p>
      <LevelChoice
        idPrefix={openOneId(phase, itemId)}
        view={view}
        value={value}
        suggested={suggested}
        disabled={disabled}
        onChange={onChange}
      />
    </fieldset>
  );
}
