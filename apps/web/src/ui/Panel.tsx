import { useId, type ReactNode } from 'react';

/** A white card with an optional heading row. */
export function Panel({
  title,
  help,
  actions,
  className = '',
  children,
}: {
  title?: ReactNode;
  help?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  const titleId = useId();
  return (
    <section
      className={`ui-panel ${className}`.trim()}
      aria-labelledby={title ? titleId : undefined}
    >
      {title && (
        <header className="ui-panel-head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {help && <p>{help}</p>}
          </div>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}
