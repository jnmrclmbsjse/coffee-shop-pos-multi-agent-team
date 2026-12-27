import type { ReactNode } from 'react';

/** The title, one line of help, and the page's actions on the right. */
export function PageHeader({
  title,
  help,
  actions,
  headingId,
  className = 'ui-page-head',
}: {
  title: ReactNode;
  help?: ReactNode;
  actions?: ReactNode;
  headingId?: string;
  /** The POS header row keeps its own look. */
  className?: string;
}) {
  return (
    <header className={className}>
      <div>
        <h1 id={headingId}>{title}</h1>
        {help && <p>{help}</p>}
      </div>
      {actions}
    </header>
  );
}
