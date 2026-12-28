import { useId, useSyncExternalStore } from 'react';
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

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  // The browser sends this when another tab changed the view.
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function chooseView(view: LevelView) {
  try {
    window.localStorage.setItem(LEVEL_VIEW_KEY, view);
    notStored = null;
  } catch {
    notStored = view;
  }
  listeners.forEach((listener) => listener());
}

/** How this browser shows levels. Every level on the page changes at once. */
export function useLevelView(): [LevelView, (view: LevelView) => void] {
  return [useSyncExternalStore(subscribe, rememberedView), chooseView];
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
    <fieldset
      className="level-view-switch"
      onKeyDown={(event) => {
        // Return would submit the count around it.
        if (event.key === 'Enter') event.preventDefault();
      }}
    >
      <legend>
        View<span className="sr-only"> levels as</span>
      </legend>
      <div className="level-view-options">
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
      </div>
    </fieldset>
  );
}
