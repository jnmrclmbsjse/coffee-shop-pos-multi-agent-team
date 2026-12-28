import { useId, type ReactNode, type Ref } from 'react';

/** A white card with an optional heading row. */
export function Panel({
  title,
  help,
  actions,
  headingRef,
  className = '',
  children,
}: {
  title?: ReactNode;
  help?: ReactNode;
  actions?: ReactNode;
  /** For a page that moves the focus to this card. */
  headingRef?: Ref<HTMLHeadingElement>;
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
            <h2
              id={titleId}
              ref={headingRef}
              tabIndex={headingRef ? -1 : undefined}
            >
              {title}
            </h2>
            {help && <p>{help}</p>}
          </div>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}
