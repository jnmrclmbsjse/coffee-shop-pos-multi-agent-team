import type { ComponentProps } from 'react';

export type ButtonKind = 'primary' | 'secondary' | 'danger';

export function buttonClass(
  kind: ButtonKind = 'secondary',
  { large = false, className = '' } = {},
): string {
  return ['ui-button', `is-${kind}`, large && 'is-large', className]
    .filter(Boolean)
    .join(' ');
}

/**
 * `busy` blocks repeat taps but keeps the normal look and the focus, so a save
 * does not flash the screen. Use `disabled` when the action is not available.
 */
export function Button({
  kind = 'secondary',
  large = false,
  busy = false,
  className,
  onClick,
  type = 'button',
  ...rest
}: ComponentProps<'button'> & {
  kind?: ButtonKind;
  /** 56px on the POS: sizes, Park and Charge. */
  large?: boolean;
  busy?: boolean;
}) {
  return (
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
    />
  );
}
