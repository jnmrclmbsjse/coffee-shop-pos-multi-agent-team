import { useRef, type ReactNode } from 'react';
import { Button } from './Button';

/**
 * One row above the table, outside its card. Filters apply on change, so there
 * is no button to apply them. `actions` sit at the end of the row, and so does
 * "Clear filters": pass `onClear` only while a filter is active.
 */
export function FilterBar({
  label,
  actions,
  onClear,
  children,
}: {
  label: string;
  actions?: ReactNode;
  onClear?: () => void;
  children: ReactNode;
}) {
  const barRef = useRef<HTMLElement>(null);
  return (
    <section ref={barRef} tabIndex={-1} className="ui-filters" aria-label={label}>
      {children}
      {(actions || onClear) && (
        <div className="ui-filters-actions">
          {actions}
          {onClear && (
            <Button
              onClick={() => {
                onClear();
                // The button goes away, and the focus would go with it.
                barRef.current?.focus({ preventScroll: true });
              }}
            >
              Clear filters
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

/** What the filters found. Read out when it changes. */
export function ResultCount({
  busy = false,
  children,
}: {
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="ui-results">
      <p aria-live="polite">{children}</p>
      {busy && <span>Updating…</span>}
    </div>
  );
}
