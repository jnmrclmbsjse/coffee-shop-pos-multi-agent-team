import type { ReactNode, Ref } from 'react';

/** The title, one line of help, and the page's actions on the right. */
export function PageHeader({
  title,
  help,
  actions,
  headingId,
  headingRef,
  className = 'ui-page-head',
}: {
  title: ReactNode;
  help?: ReactNode;
  actions?: ReactNode;
  headingId?: string;
  /** For a page that moves the focus to its title. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** The POS header row keeps its own look. */
  className?: string;
}) {
  return (
    <header className={className}>
      <div>
        <h1
          id={headingId}
          ref={headingRef}
          tabIndex={headingRef ? -1 : undefined}
        >
          {title}
        </h1>
        {help && <p>{help}</p>}
      </div>
      {actions}
    </header>
  );
}
