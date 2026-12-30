import type { ComponentProps } from 'react';

/**
 * An amount inside a `Field`. The box around the unit and the input owns the
 * border, so the input drops the class the field gives it. The peso sign goes
 * before the amount, and any other unit after it.
 */
export function AmountInput({
  unit = '₱',
  inputMode = 'decimal',
  ...input
}: ComponentProps<'input'> & {
  /** Only for the eye: a label must have a word such as "cartons" too. */
  unit?: string;
}) {
  const sign = unit && (
    <span
      aria-hidden="true"
      className={/^[₱%]$/.test(unit) ? undefined : 'ui-amount-word'}
    >
      {unit}
    </span>
  );
  return (
    <span className="ui-amount">
      {unit === '₱' && sign}
      <input
        {...input}
        className={undefined}
        type="text"
        inputMode={inputMode}
      />
      {unit !== '₱' && sign}
    </span>
  );
}
