import type { ReactNode } from 'react';

/**
 * One row above the table, outside its card. Filters apply on change, so there
 * is no button to apply them. `actions` sit at the end of the row.
 */
export function FilterBar({
  label,
  actions,
  children,
}: {
  label: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="ui-filters" aria-label={label}>
      {children}
      {actions && <div className="ui-filters-actions">{actions}</div>}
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
