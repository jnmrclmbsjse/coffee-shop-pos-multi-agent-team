import type { ComponentProps } from 'react';

/**
 * An amount inside a `Field`. The box around the sign and the input owns the
 * border, so the input drops the class the field gives it.
 */
export function AmountInput({
  unit = '₱',
  ...input
}: ComponentProps<'input'> & { unit?: '₱' | '%' }) {
  return (
    <span className="ui-amount">
      {unit === '₱' && <span aria-hidden="true">₱</span>}
      <input {...input} className={undefined} type="text" inputMode="decimal" />
      {unit === '%' && <span aria-hidden="true">%</span>}
    </span>
  );
}
