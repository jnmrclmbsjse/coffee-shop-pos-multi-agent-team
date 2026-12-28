import { useEffect, useState, type ComponentProps } from 'react';

export type ButtonKind = 'primary' | 'secondary' | 'danger';

export function buttonClass(
  kind: ButtonKind = 'secondary',
  { large = false, className = '' } = {},
): string {
  return ['ui-button', `is-${kind}`, large && 'is-large', className]
    .filter(Boolean)
    .join(' ');
}

/** A shorter save never shows the busy text, so it does not flash. */
const SLOW_MS = 300;

/** Two buttons can start one save. Only the first of them is read out. */
let isSaid = false;

function useBusyText(busy: boolean) {
  const [state, setState] = useState({ isShown: false, isSaid: false });
  useEffect(() => {
    if (!busy) return;
    let isMine = false;
    const timer = window.setTimeout(() => {
      isMine = !isSaid;
      isSaid = true;
      setState({ isShown: true, isSaid: isMine });
    }, SLOW_MS);
    return () => {
      window.clearTimeout(timer);
      if (isMine) isSaid = false;
      setState({ isShown: false, isSaid: false });
    };
  }, [busy]);
  return state;
}

/**
 * `busy` blocks repeat taps but keeps the normal look and the focus, so a save
 * does not flash the screen. Use `disabled` when the action is not available.
 *
 * `busyText` lies over the label when that takes longer. The label keeps its
 * room and its name, so nothing jumps and the button is still found by it.
 */
export function Button({
  kind = 'secondary',
  large = false,
  busy = false,
  busyText,
  className,
  children,
  onClick,
  type = 'button',
  ...rest
}: ComponentProps<'button'> & {
  kind?: ButtonKind;
  /** 56px on the POS: sizes, Park and Charge. */
  large?: boolean;
  busy?: boolean;
  busyText?: string;
}) {
  const slow = useBusyText(busy && busyText !== undefined);
  const button = (
    <button
      {...rest}
      type={type}
      className={buttonClass(kind, { large, className })}
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      onClick={(event) => {
        if (busy) event.preventDefault();
        else onClick?.(event);
      }}
    >
      {busyText === undefined ? (
        children
      ) : (
        <>
          <span className={`ui-button-label${slow.isShown ? ' is-hidden' : ''}`}>
            {children}
          </span>
          {slow.isShown && (
            <span className="ui-button-busy" aria-hidden="true">
              {busyText}
            </span>
          )}
        </>
      )}
    </button>
  );
  if (busyText === undefined) return button;
  return (
    <>
      {button}
      <span className="sr-only" aria-live="polite">
        {slow.isSaid && busyText}
      </span>
    </>
  );
}
