import type { ComponentProps } from 'react';

/**
 * A peso amount inside a `Field`. The box around the sign and the input owns
 * the border, so the input drops the class the field gives it.
 */
export function AmountInput(input: ComponentProps<'input'>) {
  return (
    <span className="ui-amount">
      <span aria-hidden="true">₱</span>
      <input {...input} className={undefined} type="text" inputMode="decimal" />
    </span>
  );
}
