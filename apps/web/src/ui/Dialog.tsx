import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href]';

function controlsIn(area: HTMLElement): HTMLElement[] {
  return Array.from(area.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (control) => !control.closest('[inert]'),
  );
}

/** Keep Tab inside an open window. */
export function trapDialogFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'Tab') return;
  const controls = controlsIn(event.currentTarget);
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
 * Safari does not focus a tapped button, so document.activeElement cannot name
 * the opener there. Remember the last control pressed instead.
 */
let lastPressed: HTMLElement | null = null;
document.addEventListener(
  'pointerdown',
  (event) => {
    lastPressed =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>(FOCUSABLE)
        : null;
  },
  true,
);
document.addEventListener('keydown', () => (lastPressed = null), true);

function findOpener(): HTMLElement | null {
  const active = document.activeElement as HTMLElement | null;
  if (lastPressed && (!active || active.contains(lastPressed))) {
    return lastPressed;
  }
  return active;
}

/** The open windows, newest last. */
const openStack: { window: HTMLElement; escape: () => void }[] = [];
// On the document, because focus falls to the page when the focused control is
// removed. Only the newest window answers.
document.addEventListener(
  'keydown',
  (event) => {
    const top = openStack.at(-1);
    if (!top || event.isComposing) return;
    if (event.key === 'Escape') {
      // It first closes the list of a search field in the window.
      if (document.activeElement?.matches('[role="combobox"][aria-expanded="true"]')) {
        return;
      }
      event.stopPropagation();
      // A held key must not close the window under this one.
      if (!event.repeat) top.escape();
    } else if (
      event.key === 'Tab' &&
      (!document.activeElement || document.activeElement === document.body)
    ) {
      event.preventDefault();
      controlsIn(top.window)
        .at(event.shiftKey ? -1 : 0)
        ?.focus();
    }
  },
  true,
);

let openWindows = 0;
let pageOverflow = '';

/** Counts windows, so closing several at once still frees the page. */
function lockPageScroll() {
  if (openWindows === 0) {
    pageOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  openWindows += 1;
  return () => {
    openWindows -= 1;
    if (openWindows === 0) document.body.style.overflow = pageOverflow;
  };
}

interface DialogProps {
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
  /** Where focus goes when the opener has been removed or disabled. */
  fallbackFocusRef?: RefObject<HTMLElement | null>;
  /**
   * While saving, Esc, the close button and a second send do nothing, and the
   * fields cannot change: what is typed then would not be saved.
   */
  busy?: boolean;
  wide?: boolean;
  role?: 'dialog' | 'alertdialog';
  children?: ReactNode;
}

/**
 * The one window. Render it only while it is open: it takes focus when it
 * mounts and gives it back to the opener when it unmounts.
 *
 * Focus starts on the heading unless `initialFocusRef` names a field. The POS
 * keeps the default, so the on-screen keyboard does not cover the window.
 *
 * One window may open another, even from inside its form.
 */
export function Dialog(props: DialogProps) {
  // Found once, after the page is there: a window can be open on first render,
  // and moving it later would lose what was typed.
  const [frame, setFrame] = useState<Element | null>(null);
  useLayoutEffect(() => {
    // Inside the POS frame, so POS windows keep their POS sizes.
    setFrame(document.querySelector('.staff-inventory-shell') ?? document.body);
  }, []);
  return frame && createPortal(<DialogWindow {...props} />, frame);
}

function DialogWindow({
  title,
  description,
  onClose,
  onSubmit,
  actions,
  startAction,
  initialFocusRef,
  returnFocusRef,
  fallbackFocusRef,
  busy = false,
  wide = false,
  role = 'dialog',
  children,
}: DialogProps) {
  const id = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const windowRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  /** Where focus was in the body before a save locked it. */
  const lockedRef = useRef<HTMLElement | null>(null);
  const wasBusyRef = useRef(false);
  const escapeRef = useRef(() => undefined as void);

  useEffect(() => {
    escapeRef.current = () => {
      if (!busy) onClose();
    };
  });

  useEffect(() => {
    const entry = {
      window: windowRef.current!,
      escape: () => escapeRef.current(),
    };
    openStack.push(entry);
    return () => {
      openStack.splice(openStack.indexOf(entry), 1);
    };
  }, []);

  useLayoutEffect(() => {
    const active = document.activeElement as HTMLElement | null;
    if (busy) {
      wasBusyRef.current = true;
      if (!bodyRef.current?.contains(active)) return;
      lockedRef.current = active;
      windowRef.current?.focus({ preventScroll: true });
      return;
    }
    const locked = lockedRef.current;
    lockedRef.current = null;
    if (!wasBusyRef.current) return;
    wasBusyRef.current = false;
    if (active !== document.body && !windowRef.current?.contains(active)) return;
    // A field refused by the server could not take focus while it was locked.
    const refused = bodyRef.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]',
    );
    if (refused) refused.focus();
    else if (active === windowRef.current || active === document.body)
      locked?.focus();
  }, [busy]);

  useEffect(() => {
    const opener = findOpener();
    (initialFocusRef?.current ?? headingRef.current)?.focus();
    const unlockPageScroll = lockPageScroll();
    return () => {
      unlockPageScroll();
      const target = returnFocusRef?.current ?? opener;
      if (target?.isConnected && !target.matches(':disabled')) target.focus();
      else fallbackFocusRef?.current?.focus();
    };
    // Focus moves once, when the window opens.
  }, []);

  const content = (
    <>
      {/* Not on the window: a screen reader can keep quiet in a busy part. */}
      <div
        className="ui-dialog-body"
        ref={bodyRef}
        inert={busy}
        aria-busy={busy || undefined}
      >
        {children}
      </div>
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
    <div
      className="ui-dialog-backdrop"
      onMouseDown={(event) => {
        // A press outside must not take focus out of the window.
        if (event.target === event.currentTarget) event.preventDefault();
      }}
    >
      <section
        ref={windowRef}
        className={`ui-dialog${wide ? ' is-wide' : ''}`}
        role={role}
        aria-modal="true"
        tabIndex={-1}
        aria-labelledby={`${id}-title`}
        aria-describedby={description ? `${id}-description` : undefined}
        onKeyDown={(event) => {
          // React events pass through a portal, so stop them reaching the
          // window or page behind.
          event.stopPropagation();
          trapDialogFocus(event);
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
          <form
            noValidate
            onSubmit={(event) => {
              event.stopPropagation();
              if (busy) event.preventDefault();
              else onSubmit(event);
            }}
          >
            {content}
          </form>
        ) : (
          content
        )}
      </section>
    </div>
  );
}
