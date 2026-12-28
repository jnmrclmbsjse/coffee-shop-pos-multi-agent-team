import type { StockLevel } from '@coffee-shop/shared';
import { levelShare } from './stock-levels';
import './levels.css';

const TOP = 2;
const HEIGHT = 48;
const heightOf = (share: number) => TOP + HEIGHT * (1 - share);

/** A container that is as full as the level. Always write the level beside it. */
export function LevelDrawing({ level }: { level: StockLevel }) {
  const share = levelShare(level);
  return (
    <svg
      className="level-drawing"
      viewBox="0 0 38 52"
      aria-hidden="true"
      focusable="false"
    >
      <rect className="level-drawing-inside" x="2" y={TOP} width="26" height={HEIGHT} />
      <rect
        className="level-drawing-fill"
        x="2"
        y={heightOf(share)}
        width="26"
        height={HEIGHT * share}
      />
      <path className="level-drawing-wall" d={`M2 1V${TOP + HEIGHT}H28V1`} />
      {[0.25, 0.5, 0.75].map((mark) => (
        <line
          className="level-drawing-mark"
          key={mark}
          x1="31"
          x2="37"
          y1={heightOf(mark)}
          y2={heightOf(mark)}
        />
      ))}
    </svg>
  );
}
