import type { ComponentProps } from 'react';

/** Text, not number: the page checks the amount and keeps what was typed. */
export function MoneyInput(props: ComponentProps<'input'>) {
  return (
    <span className="ui-money">
      <span aria-hidden="true">₱</span>
      <input
        {...props}
        type="text"
        inputMode="decimal"
        autoComplete="off"
      />
    </span>
  );
}
