import { DayType, type ParLevel, type StockLevel } from '@coffee-shop/shared';
import { LevelDrawing } from './LevelDrawing';
import { useLevelView } from './LevelViewSwitch';
import { STOCK_LEVEL_NAMES } from './stock-levels';

/** A saved level on an owner screen: the drawing and the words. */
export function StockLevelValue({
  level,
  className = '',
}: {
  level: StockLevel | null;
  className?: string;
}) {
  if (level === null) return <span className={className}>Unavailable</span>;
  return (
    <span className={`level-value ${className}`}>
      <LevelDrawing level={level} />
      {STOCK_LEVEL_NAMES[level]}
    </span>
  );
}

/** A level that staff only read: drawn when this browser shows pictures. */
export function StaffLevelValue({ level }: { level: StockLevel }) {
  const [view] = useLevelView();
  return view === 'pictures' ? (
    <StockLevelValue level={level} />
  ) : (
    STOCK_LEVEL_NAMES[level]
  );
}

/** The targets of an item that is counted by level, for the item list. */
export function LevelTargets({ targets }: { targets: ParLevel[] }) {
  return targets.map(
    ({ dayType, parLevel }) =>
      parLevel !== null && (
        <span className="level-target" key={dayType}>
          {dayType === DayType.NORMAL ? 'Target, normal day' : 'Target, peak day'}{' '}
          <StockLevelValue level={parLevel} />
        </span>
      ),
  );
}
