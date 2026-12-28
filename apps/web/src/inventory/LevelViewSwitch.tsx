import { useId, useState } from 'react';
import { LevelTick } from './LevelChoice';
import './levels.css';

export type LevelView = 'words' | 'pictures';

const VIEW_NAMES: Record<LevelView, string> = {
  words: 'Words',
  pictures: 'Pictures',
};
const LEVEL_VIEW_KEY = 'ucm.level-view.v1';

/** Used only when the browser refuses to store. Gone when the page closes. */
let notStored: LevelView | null = null;

function rememberedView(): LevelView {
  if (notStored !== null) return notStored;
  try {
    return window.localStorage.getItem(LEVEL_VIEW_KEY) === 'pictures'
      ? 'pictures'
      : 'words';
  } catch {
    return 'words';
  }
}

/** How this browser shows levels, for everyone who uses it. */
export function useLevelView(): [LevelView, (view: LevelView) => void] {
  const [view, setView] = useState(rememberedView);
  return [
    view,
    (next) => {
      setView(next);
      try {
        window.localStorage.setItem(LEVEL_VIEW_KEY, next);
        notStored = null;
      } catch {
        notStored = next;
      }
    },
  ];
}

/** Keep it above the rows and out of the sticky bar, so that it never moves. */
export function LevelViewSwitch({
  value,
  onChange,
}: {
  value: LevelView;
  onChange: (view: LevelView) => void;
}) {
  const id = useId();
  return (
    <fieldset className="level-view-switch">
      <legend>
        View<span className="sr-only"> levels as</span>
      </legend>
      {(Object.keys(VIEW_NAMES) as LevelView[]).map((view) => (
        <div className="level-option" key={view}>
          <input
            id={`${id}-${view}`}
            type="radio"
            name={id}
            value={view}
            checked={value === view}
            onChange={() => onChange(view)}
          />
          <label htmlFor={`${id}-${view}`}>
            <span>{VIEW_NAMES[view]}</span>
            <LevelTick />
          </label>
        </div>
      ))}
    </fieldset>
  );
}
