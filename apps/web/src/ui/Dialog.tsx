import {
  useEffect,
  useId,
  useRef,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href]';

/** Keep Tab inside an open window. */
export function trapDialogFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'Tab') return;
  const controls = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE),
  );
  const first = controls[0];
  const last = controls.at(-1);
  if (!first || !last) return;
  const active = document.activeElement;
  // The heading can hold focus, and it comes before the first control.
  const beforeFirst = active === first || !controls.includes(active as HTMLElement);
  if (event.shiftKey && beforeFirst) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * The one window. Render it only while it is open: it takes focus when it
 * mounts and gives it back to the opener when it unmounts.
 *
 * Focus starts on the heading unless `initialFocusRef` names a field. The POS
 * keeps the default, so the on-screen keyboard does not cover the window.
 */
export function Dialog({
  title,
  description,
  onClose,
  onSubmit,
  actions,
  startAction,
  initialFocusRef,
  returnFocusRef,
  busy = false,
  wide = false,
  role = 'dialog',
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  onClose: () => void;
  /** Makes the window a form, so Return in a field sends it. */
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  /** Cancel, then the main action. */
  actions?: ReactNode;
  /** A delete or "set off" action, kept apart on the left. */
  startAction?: ReactNode;
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Only when the opener is gone by the time the window closes. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  /** While saving, Esc and the close button do nothing. */
  busy?: boolean;
  wide?: boolean;
  role?: 'dialog' | 'alertdialog';
  children?: ReactNode;
}) {
  const id = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    (initialFocusRef?.current ?? headingRef.current)?.focus();
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      const target = returnFocusRef?.current ?? opener;
      if (target?.isConnected) target.focus();
    };
    // Focus moves once, when the window opens.
  }, []);

  const content = (
    <>
      <div className="ui-dialog-body">{children}</div>
      {(actions || startAction) && (
        <div className="ui-dialog-actions">
          {startAction && (
            <div className="ui-dialog-start-action">{startAction}</div>
          )}
          {actions}
        </div>
      )}
    </>
  );

  return (
    <div className="ui-dialog-backdrop">
      <section
        className={`ui-dialog${wide ? ' is-wide' : ''}`}
        role={role}
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={description ? `${id}-description` : undefined}
        aria-busy={busy || undefined}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            if (!busy) onClose();
          } else {
            trapDialogFocus(event);
          }
        }}
      >
        <header className="ui-dialog-head">
          <div>
            <h2 id={`${id}-title`} ref={headingRef} tabIndex={-1}>
              {title}
            </h2>
            {description && <p id={`${id}-description`}>{description}</p>}
          </div>
          <button
            className="ui-dialog-close"
            type="button"
            aria-label="Close"
            aria-disabled={busy || undefined}
            onClick={() => {
              if (!busy) onClose();
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </header>
        {onSubmit ? (
          <form noValidate onSubmit={onSubmit}>
            {content}
          </form>
        ) : (
          content
        )}
      </section>
    </div>
  );
}
